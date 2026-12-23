const PDF = require('./pdf');
const { allActionsSigned } = require('./auth');
const { createPrepareTransaction, readPrepareTransaction } = require('./transaction');
const { zipDocumentTransaction, zipPackage } = require('./archive');
const { uploaderKey } = require('./signature-merge');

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
  try {
    for (const [name, part] of files) {
      entries.push({ name, data: await new PDF(app).generateCompletedPDF(record, { ...options, part }) });
    }
  } catch (err) {
    throw new Error(`The completed PDF could not be generated: ${err.message}`);
  }
  return zipDocumentTransaction(app, record, transaction, entries);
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
    const archive = await buildServerDocumentArchive(mod.app, record, null, { timeZone: data?.time_zone, part: data?.part });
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
