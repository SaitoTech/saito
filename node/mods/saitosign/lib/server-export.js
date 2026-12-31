const PDF = require('./pdf');
const { allActionsSigned } = require('./auth');
const { createPrepareTransaction, readPrepareTransaction } = require('./transaction');
const { zipDocumentTransaction, zipPackage } = require('./archive');
const { uploaderKey } = require('./signature-merge');
const { verifyChainProof } = require('./chain-proof');
const { rememberFiles } = require('./file-check');
const { webCrypto } = require('./email-code');

async function sha256(data) {
  return Buffer.from(await webCrypto().subtle.digest('SHA-256', data)).toString('hex');
}

async function buildServerDocumentArchive(app, record, tx = null, options = {}) {
  const transaction = tx || await createPrepareTransaction(app, record);
  const actions = Array.isArray(record?.actions) ? record.actions : [];
  const required = actions.filter((action) => action.type === 'signature' || action.type === 'initial');
  if (record?.finalized !== true || !record?.hash || !required.length
    || allActionsSigned(app, actions, record?.users, record) !== true) {
    return zipDocumentTransaction(app, record, transaction);
  }

  // The package holds the signed document and its certificate as two files.
  // 'both' adds them as one PDF, for people who asked for that.
  const files = [['signed.pdf', 'document'], ['certificate.pdf', 'certificate']];
  if (options.part === 'both') files.push(['signed-with-certificate.pdf', 'both']);
  const entries = [];
  const made = [];
  try {
    for (const [name, part] of files) {
      const data = await new PDF(app).generateCompletedPDF(record, { ...options, part });
      entries.push({ name, data });
      made.push({ part, hash: await sha256(data) });
    }
  } catch (err) {
    throw new Error(`The completed PDF could not be generated: ${err.message}`);
  }
  return { ...(await zipDocumentTransaction(app, record, transaction, entries)), made };
}

async function handleCompletedExportRequest(mod, data, tx) {
  const authenticated = uploaderKey(mod.app, tx);
  if (!authenticated.ok) {
    return { success: false, error: authenticated.error };
  }
  let record;
  try {
    record = readPrepareTransaction(mod.app, data?.transaction || '');
  } catch (err) {
    return { success: false, error: err?.message || 'The signing transaction could not be read.' };
  }
  const actions = Array.isArray(record?.actions) ? record.actions : [];
  const required = actions.filter((action) => action.type === 'signature' || action.type === 'initial');
  if (record?.finalized !== true || !required.length || allActionsSigned(mod.app, actions, record?.users, record) !== true) {
    return { success: false, error: 'The document does not have valid signatures from every required signer.' };
  }
  try {
    // Another server's blockchain ID is left off: this server cannot answer
    // for it, and a check there would not know the PDF made here.
    const ours = verifyChainProof(mod.app, record)
      && record.chainProof.publickey === String(mod.publicKey || await mod.app.wallet.getPublicKey()).trim();
    if (!ours) delete record.chainProof;
    const archive = await buildServerDocumentArchive(mod.app, record, null, { timeZone: data?.time_zone, part: data?.part });
    // Before the file is handed over: a download the check page does not know
    // would be called altered.
    if (ours) await rememberFiles(mod, record.chainProof.id, archive.made);
    return {
      success: true,
      filename: archive.filename,
      document: zipPackage(archive.bytes)
    };
  } catch (err) {
    return { success: false, error: err?.message || 'The completed ZIP could not be generated.' };
  }
}

module.exports = { buildServerDocumentArchive, handleCompletedExportRequest };
