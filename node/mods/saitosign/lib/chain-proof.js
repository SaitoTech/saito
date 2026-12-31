// The Saito blockchain ID of a finished document (asked for by Arnold since
// October). When the last person has signed, the server prepares one Saito
// transaction that carries two fingerprints: of the version signed, and of
// the whole set of signatures. The transaction's own signature is the ID, so
// it is known before the PDF is made and can be printed on it. No name,
// email address, file name or page content goes on the blockchain.
const { documentHash, verifyServerAttestation } = require('./auth');

const { checkerHTML } = require('./file-check');

const MODULE = 'SaitoSign';
const REQUEST = 'saitosign document proof';
const ID = /^[0-9a-f]{128}$/;

// Covers the documents, every signature and the completion time.
function recordFingerprint(app, record) {
  const proof = record?.serverFinalization;
  return proof?.message && proof?.signature ? app.crypto.hash(`${proof.message}|${proof.signature}`) : '';
}

function proofStatement(proof) {
  return `SaitoSign blockchain ID ${proof.id} records document ${proof.document_hash} with signing record ${proof.record_hash} at ${proof.url}`;
}

function proofUrl(origin, id) {
  return origin && ID.test(id) ? `${origin}/saitosign/proof/${id}` : '';
}

// Prepares and signs the transaction. It is sent only after the document has
// been saved, by sendChainProof.
async function createChainProof(app, record, serverKey, origin) {
  if (!record?.serverFinalization || record.chainProof || verifyServerAttestation(app, record, serverKey) !== true) {
    return null;
  }
  const document_hash = String(record.hash || '').trim();
  if (document_hash !== documentHash(app, record)) return null;
  const record_hash = recordFingerprint(app, record);
  const tx = await app.wallet.createUnsignedTransactionWithDefaultFee(serverKey);
  tx.msg = { module: MODULE, request: REQUEST, data: { version: 1, document_hash, record_hash } };
  await tx.sign();
  const id = String(tx.signature || '').toLowerCase();
  if (!ID.test(id)) {
    throw new Error('the transaction has no ID');
  }
  const proof = { version: 1, id, document_hash, record_hash, url: proofUrl(origin, id), publickey: serverKey };
  proof.signature = app.crypto.signMessage(proofStatement(proof), await app.wallet.getPrivateKey());
  record.chainProof = proof;
  return tx;
}

// The ID is printed only if the same server that completed the document vouches
// for it, and it belongs to exactly this document and these signatures.
function verifyChainProof(app, record) {
  const proof = record?.chainProof;
  const serverKey = String(record?.serverFinalization?.publickey || '').trim();
  if (!proof || Number(proof.version) !== 1 || !ID.test(String(proof.id || '')) || !serverKey || proof.publickey !== serverKey
    || !/^(https?:\/\/[^\s"'<>]+)?$/.test(String(proof.url || ''))) {
    return false;
  }
  return verifyServerAttestation(app, record, serverKey) === true
    && proof.document_hash === String(record.hash || '').trim()
    // Worked out again, so a changed page, name or box position is noticed.
    && proof.document_hash === documentHash(app, record)
    && proof.record_hash === recordFingerprint(app, record)
    && app.crypto.verifyMessage(proofStatement(proof), String(proof.signature || ''), serverKey) === true;
}

async function sendChainProof(mod, record, tx) {
  await mod.database.saveProof({ ...record.chainProof, tx_data: tx.serialize_to_web(mod.app) });
  await mod.app.network.propagateTransaction(tx);
}

function proofFromTransaction(tx) {
  const txmsg = tx.returnMessage();
  if (txmsg?.module !== MODULE || txmsg?.request !== REQUEST) return null;
  return { id: String(tx.signature || '').toLowerCase(), ...txmsg.data };
}

// Called for each block. The block is written down, because Saito nodes drop
// old blocks after a while (about four weeks with today's settings).
async function confirmChainProof(mod, blk, tx) {
  const found = proofFromTransaction(tx);
  if (!found) return false;
  return mod.database.confirmProof(found.id, {
    document_hash: String(found.document_hash || ''),
    record_hash: String(found.record_hash || ''),
    block_id: Number(blk.id),
    block_hash: String(blk.hash || ''),
    block_time: Number(blk.timestamp) || 0
  });
}

// An entry that is not in a block yet is sent again, unchanged, so its ID
// stays the same.
async function resendChainProofs(mod, now = Date.now()) {
  const waiting = await mod.database.listWaitingProofs(now - 10 * 60 * 1000);
  for (const row of waiting) {
    try {
      const Transaction = require('../../../lib/saito/transaction').default;
      const tx = new Transaction();
      tx.deserialize_from_web(mod.app, row.tx_data);
      await mod.app.network.propagateTransaction(tx);
    } catch (err) {
      console.error('SaitoSign could not resend a blockchain entry:', err?.message || err);
    }
  }
  return waiting.length;
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

// The public page behind the ID on the PDF. No names: only what is on the
// blockchain, and how to compare it.
async function proofPage(mod, id) {
  const wanted = String(id || '').toLowerCase();
  const row = ID.test(wanted) ? await mod.database.readProof(wanted) : null;
  let status = 200;
  let body = '';
  if (!row) {
    status = 404;
    body = '<h1>No record found</h1><p>This server has no document with that blockchain ID. Check that the whole ID was copied. If it came from a document, do not rely on that document until you have asked the people who signed it.</p><p><a href="/saitosign/check">Check a signed PDF</a></p>';
  } else {
    const inBlock = Number(row.block_id) > 0;
    const when = inBlock && Number(row.block_time)
      ? new Date(Number(row.block_time)).toUTCString().replace('GMT', 'UTC') : '';
    body = `<h1>${inBlock ? 'Recorded on the Saito blockchain' : 'On its way to the Saito blockchain'}</h1>
      <p>${inBlock
        ? 'Everyone who was asked to sign had signed this document when it was recorded.'
        : 'Everyone has signed. The entry has been sent and is waiting for a block. Reload this page in a minute.'}</p>
      ${inBlock ? `<dl><dt>Recorded</dt><dd>${escapeHTML(when)}</dd><dt>Block</dt><dd>${escapeHTML(row.block_id)}</dd></dl>` : ''}
      <h2>Is your PDF the signed one?</h2>
      <p>An ID can be copied onto another PDF, so check the file itself.</p>
      ${checkerHTML('saitosign', wanted)}
      <h2>Details</h2>
      <dl><dt>Fingerprint of the document</dt><dd class="code">${escapeHTML(row.document_hash)}</dd>
      <dt>Blockchain ID</dt><dd class="code">${escapeHTML(row.proof_id)}</dd>
      <dt>Fingerprint of all signatures</dt><dd class="code">${escapeHTML(row.record_hash)}</dd>
      ${inBlock ? `<dt>Block hash</dt><dd class="code">${escapeHTML(row.block_hash)}</dd>` : ''}</dl>
      ${inBlock ? `<p><a href="/explorer/tx/${escapeHTML(row.proof_id)}">See the entry in the Saito block explorer</a></p>
      <p class="small">Saito nodes drop old blocks after a while. The explorer may then no longer show the entry; this page keeps the block it was in.</p>` : ''}
      <p class="small">Only these codes were recorded. The document, names and email addresses were not.</p>`;
  }
  return { status, html: page('SaitoSign blockchain record', body) };
}

// For anyone who has a signed PDF and does not want to trust the link in it.
function checkPage() {
  return page('Check a signed PDF', `<h1>Check a signed PDF</h1>
      <p>Find out whether a PDF is exactly what SaitoSign made after everyone signed, or whether anything in it is different.</p>
      ${checkerHTML('saitosign')}`);
}

function page(title, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${title}</title>
<style>body{margin:0;background:#0a0a0a;color:#f2f0ed;font:17px/1.5 Arial,Helvetica,sans-serif}main{max-width:640px;margin:7vh auto;padding:0 24px 60px}h1{font-size:28px;line-height:1.2}h2{font-size:19px;margin:32px 0 8px}h3{font-size:20px;margin:0 0 6px}p,dd{margin:0 0 12px}dt{color:#aaa;font-size:14px}a{color:#ff7a3d}.code{font-family:Consolas,Menlo,monospace;font-size:14px;overflow-wrap:anywhere}.brand{font-weight:bold;font-size:20px}.brand span{color:#f54900}.small{color:#aaa;font-size:14px}
#file{position:absolute;opacity:0;width:1px;height:1px}#drop{display:flex;flex-direction:column;align-items:center;gap:4px;padding:32px 16px;border:2px dashed #666;border-radius:8px;cursor:pointer;text-align:center;margin-bottom:10px}#drop:hover,#drop.over,#file:focus-visible+*,.check:focus-within #drop{border-color:#f54900}#drop span{color:#aaa}
#answer:not(:empty){padding:18px;border-radius:8px;border:2px solid #666;margin-top:16px}#answer p:last-child{margin:0}#answer.good{border-color:#35b36b;background:#0d2517}#answer.good h3{color:#5fdc95}#answer.bad{border-color:#e5484d;background:#2a0f10}#answer.bad h3{color:#ff8589}</style></head>
<body><main><p class="brand">Saito<span>Sign</span></p>${body}</main></body></html>`;
}

module.exports = {
  REQUEST, createChainProof, verifyChainProof, sendChainProof, confirmChainProof, resendChainProofs, proofPage, checkPage, proofFromTransaction, recordFingerprint
};
