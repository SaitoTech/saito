// QA 22 Dec: many standard forms are protected against changes but open
// without a password. They used to fail only after everyone had signed, and
// showed one page however many they had.

const PASSWORD_MESSAGE = 'This PDF needs a password to open. Ask the person who sent it for a copy without a password, then upload that one.';

class PdfPasswordError extends Error {
  constructor() {
    super(PASSWORD_MESSAGE);
    this.name = 'PdfPasswordError';
    this.code = 'pdf-password';
  }
}

// The encryption dictionary is always referenced from the trailer, which is
// never encrypted itself.
function isProtectedPdf(text) {
  return /\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(text);
}

async function unlockLibrary() {
  // Only the server loads this library, so it stays out of the browser bundle.
  const loaded = await import(/* webpackIgnore: true */ '@cantoo/pdf-lib');
  return loaded.PDFDocument ? loaded : loaded.default;
}

async function loadProtected(PDFDocument, bytes) {
  try {
    return await PDFDocument.load(bytes, { password: '' });
  } catch (err) {
    if (/password/i.test(String(err?.message || ''))) {
      throw new PdfPasswordError();
    }
    throw err;
  }
}

// A copy without protection, for building the signed PDF. The original bytes
// are not changed and stay in the evidence package. The pages go into a new
// file because the library carries the old protection entry over on save.
async function unlockPdf(bytes) {
  const { PDFDocument } = await unlockLibrary();
  const source = await loadProtected(PDFDocument, bytes);
  const copy = await PDFDocument.create();
  (await copy.copyPages(source, source.getPageIndices())).forEach((page) => copy.addPage(page));
  return copy.save();
}

async function describeInBrowser(bytes) {
  const root = '/saitosign/pdfjs/';
  const pdfjs = await import(/* webpackIgnore: true */ root + 'build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(root, window.location.href).href + 'build/pdf.worker.min.mjs';
  // pdf.js takes ownership of the bytes it is given, so hand it a copy.
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    const [left, bottom, right, top] = page.view;
    return { page_count: document.numPages, page_width: right - left, page_height: top - bottom };
  } catch (err) {
    if (err?.name === 'PasswordException') {
      throw new PdfPasswordError();
    }
    throw err;
  } finally {
    task.destroy();
  }
}

async function describeOnServer(bytes) {
  const { PDFDocument } = await unlockLibrary();
  const document = await loadProtected(PDFDocument, bytes);
  const { width, height } = document.getPage(0).getCropBox();
  return { page_count: document.getPageCount(), page_width: width, page_height: height };
}

async function describeProtectedPdf(bytes) {
  return typeof window !== 'undefined' ? describeInBrowser(bytes) : describeOnServer(bytes);
}

module.exports = { PASSWORD_MESSAGE, PdfPasswordError, isProtectedPdf, unlockPdf, describeProtectedPdf };
