const { createPrepareTransaction, looksLikeWebTransaction } = require('./transaction');
const { createZip } = require('./zip');

const ARCHIVE_README = '';

function archiveBaseName(record) {
  return String(record?.document?.name || 'document.pdf').replace(/\.pdf$/i, '') || 'document';
}

function pdfZipEntries(record) {
  const used = new Set();
  const list = Array.isArray(record?.document?.pdf) ? record.document.pdf : [];
  return list.map((entry, index) => ({
    name: `PDFs/${safePdfFilename(entry?.name, index, used)}`,
    data: Uint8Array.from(Buffer.from(String(entry?.pdf || ''), 'base64'))
  }));
}

function signerFolderName(name, index, used) {
  const base = String(name || 'Signer')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^[_\.]+|[_\.]+$/g, '') || 'Signer';
  let folder = base;
  let suffix = 2;
  while (used.has(folder.toLowerCase())) {
    folder = `${base}_${suffix}`;
    suffix += 1;
  }
  used.add(folder.toLowerCase());
  return folder;
}

function imageFile(image, preferredName) {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(String(image || '').trim());
  if (!match) return null;
  const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/tiff': 'tiff' })[match[1].toLowerCase()]
    || match[1].split('/')[1].replace(/[^a-z0-9]+/g, '') || 'img';
  return {
    name: `${preferredName}.${extension}`,
    data: Uint8Array.from(Buffer.from(match[2].replace(/\s/g, ''), 'base64'))
  };
}

function signerEvidenceEntries(app, record) {
  const used = new Set();
  const users = Array.isArray(record?.users) ? record.users : [];
  const actions = Array.isArray(record?.actions) ? record.actions : [];
  return users.flatMap((user, userIndex) => {
    const folder = signerFolderName(user?.name, userIndex, used);
    const prefix = `signers/${folder}/`;
    const signatures = (Array.isArray(user?.signatures) ? user.signatures : []).map((entry) => {
      const action = actions.find((item) => Number(item?.id) === Number(entry?.id) && Number(item?.user) === userIndex);
      return {
        ...entry,
        ...(action ? { action: {
          id: Number(action.id),
          type: action.type,
          user: Number(action.user),
          page: Number(action.page) || 0,
          x: Number(action.x),
          y: Number(action.y),
          width: Number(action.width),
          height: Number(action.height),
          ...(action.group ? { group: String(action.group) } : {})
        } } : {})
      };
    });
    const verifications = [];
    const images = [];
    (Array.isArray(user?.verifications) ? user.verifications : []).forEach((entry, verificationIndex) => {
      const proof = { ...entry };
      for (const [field, label] of [['photo', 'photo'], ['image', 'passport']]) {
        const image = imageFile(proof[field], `${label}${verificationIndex ? `-${verificationIndex + 1}` : ''}`);
        if (image) {
          images.push({ ...image, name: `${prefix}${image.name}` });
          delete proof[field];
        }
      }
      verifications.push(proof);
    });
    return [
      { name: `${prefix}signatures.json`, data: new TextEncoder().encode(JSON.stringify({ signer: { name: user?.name || '', email: user?.email || '', publickey: user?.publickey || '' }, signatures }, null, 2) + '\n') },
      { name: `${prefix}verification.json`, data: new TextEncoder().encode(JSON.stringify(verifications, null, 2) + '\n') },
      ...images
    ];
  });
}

function archiveReadme(app, record, tx) {
  const dateValue = Number(tx?.timestamp);
  const date = new Date(Number.isFinite(dateValue) && dateValue > 0 ? dateValue : Date.now()).toISOString().slice(0, 10);
  const serverKey = String(record?.serverFinalization?.publickey || app?.wallet?.publicKey || '').trim();
  const filename = `${archiveBaseName(record)}.saitosign`;
  return `This is a SaitoSign .zip archive. It contains all of the files and digital signatures generated as part of the document creation and signing process. It was created on ${date} by the SaitoSign server identified by publickey ${serverKey}.\n\nIf you need assistance reading these signatures, drag-and-drop the ${filename} file into the document upload box at https://saito.io/saitosign or any other server on the Saito Network running the SaitoSign application. This will open the document in your browser and allow you to manually check the validity of the cryptographic signatures.\n\nFor convenience, the cryptographic signatures and photos and other materials are also included directly in this folder, along with instructions to verify them manually as needed.\n`;
}

function safePdfFilename(original, index, used) {
  let base = String(original || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .trim()
    .replace(/[^\w.\- ()[\]]+/g, '_')
    .replace(/^\.+/, '');
  if (!base) {
    base = `document-${index + 1}.pdf`;
  }
  if (!/\.pdf$/i.test(base)) {
    base = `${base}.pdf`;
  }
  let name = base;
  let suffix = 2;
  while (used.has(name.toLowerCase())) {
    name = `${base.replace(/\.pdf$/i, '')}-${suffix}.pdf`;
    suffix += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

function textFromZip(entries) {
  const candidates = [];
  const seen = new Set();
  (entries || []).forEach((entry) => {
    const path = zipEntryPath(entry?.name);
    if (!path) {
      return;
    }
    const parts = path.split('/');
    if (parts[0].toLowerCase() === 'pdfs') {
      return;
    }
    const base = parts[parts.length - 1] || '';
    if (/^readme\.txt$/i.test(base)) {
      return;
    }
    const text = new TextDecoder().decode(entry.data).trim();
    if (!/\.saitosign$/i.test(base) && !looksLikeWebTransaction(text)) {
      return;
    }
    const key = path.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    candidates.push({ path, text });
  });
  if (candidates.length > 1) {
    throw new Error('That ZIP archive contains more than one SaitoSign document.');
  }
  if (!candidates.length) {
    return '';
  }
  return candidates[0].text;
}

function zipEntryPath(name) {
  const parts = String(name || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.');
  if (!parts.length || parts.some((part) => part === '..')) {
    return '';
  }
  return parts.join('/');
}

function bytesToBase64(bytes) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < source.length; i += chunk) {
    binary += String.fromCharCode.apply(null, source.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(String(value || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function zipDocumentTransaction(app, record, tx, extraEntries = []) {
  const base = archiveBaseName(record);
  const files = [
    ...(Array.isArray(extraEntries) ? extraEntries : []),
    { name: `${base}.saitosign`, data: new TextEncoder().encode(tx.serialize_to_web(app)) },
    { name: 'readme.txt', data: new TextEncoder().encode(archiveReadme(app, record, tx)) },
    ...pdfZipEntries(record),
    ...signerEvidenceEntries(app, record)
  ];
  const bytes = createZip(files);
  return { bytes, filename: `${base}.zip` };
}

async function buildDocumentArchive(app, record) {
  const tx = await createPrepareTransaction(app, record);
  return await zipDocumentTransaction(app, record, tx);
}

function zipPackage(bytes) {
  return { format: 'saitosign-zip', archive: bytesToBase64(bytes) };
}

module.exports = {
  ARCHIVE_README,
  buildDocumentArchive,
  zipDocumentTransaction,
  bytesToBase64,
  base64ToBytes,
  textFromZip,
  zipPackage
};
