const { PDFDocument, PDFName, PDFNumber, StandardFonts, rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const { FontStack, drawText, fallbackFonts } = require('./pdf-fonts');
const { allActionsSigned, emailEvidence, verifyServerAttestation } = require('./auth');
const { pdfEntries } = require('./document');
const { isProtectedPdf, unlockPdf } = require('./protected-pdf');

const SIGNATURE_FONT_URL = '/saitosign/fonts/dancing-script-latin-400-normal.woff';
const SIGNATURE_FONT_FILE = 'dancing-script-latin-400-normal.woff';
// Private page entry: how many SaitoSign lines the page already carries.
const LINE_COUNT = 'SaitoSignLines';
const UNAVAILABLE_TIME = 'Not recorded in the SaitoSign signing record';
let signatureFontPromise = null;

// QA: readable local time instead of raw ISO, e.g.
// "Dec 17, 2026, 10:46 PM PST". Unicode spaces some locales insert are
// replaced so the standard PDF fonts can encode the text.
// QA: the completed PDF is built on the server, so local time would be the
// server's time zone. Use UTC, which reads the same for every party.
// QA 21 Dec: UTC alone showed the next day's date for an evening signing in
// BC, so the downloader's own time zone (sent with the request) can be shown
// beside it.
function formatTime(value, timeZone = 'UTC') {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleString('en-US', {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'short'
    }).replace(/[\u00a0\u202f\u2009]/g, ' ');
  } catch (err) {
    return date.toISOString();
  }
}

// A time zone name from a request, or '' if it is missing, unknown or UTC.
function knownTimeZone(value) {
  const zone = typeof value === 'string' ? value.trim() : '';
  if (!zone || zone.length > 64) return '';
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
    return ['UTC', 'Etc/UTC', 'GMT', 'Etc/GMT'].includes(resolved) ? '' : resolved;
  } catch (err) {
    return '';
  }
}

class PDF {
  constructor(app) {
    this.app = app;
  }

  // options.part: 'document' (the signed pages only), 'certificate', or 'both'
  // (the signed pages, then the certificate).
  async generateCompletedPDF(session, options = {}) {
    const withDocument = options.part !== 'certificate';
    const withCertificate = options.part !== 'document';
    const timeZone = knownTimeZone(options.timeZone);
    const sources = pdfEntries(session);
    const actions = Array.isArray(session?.actions) ? session.actions : [];
    const required = actions.filter((action) => action.type === 'signature' || action.type === 'initial');
    if (!sources.length || !required.length || allActionsSigned(this.app, actions, session?.users, session) !== true) {
      throw new Error('The signing session is not complete, so signed.pdf cannot be generated.');
    }

    const signatureFontBytes = await this.loadSignatureFont();
    const output = await PDFDocument.create();
    output.registerFontkit(fontkit);
    const script = await output.embedFont(signatureFontBytes, { subset: true });
    const [plain, plainBold, plainItalic] = await Promise.all(
      [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique].map((font) => output.embedFont(font))
    );
    const printed = [...sources.map((source) => source?.name), ...(session?.users || []).flatMap((user) => [user?.name, user?.email])]
      .map((value) => String(value || '').normalize('NFC'));
    const fallbacks = await fallbackFonts(output, [...printed, ...printed.map((value) => value.toUpperCase())], [plain]);
    const signatureFont = new FontStack(script, fallbacks, { whole: true, plain });
    const regular = new FontStack(plain, fallbacks);
    const bold = new FontStack(plainBold, fallbacks);
    const italic = new FontStack(plainItalic, fallbacks);
    const pageMap = [];
    const documents = [];
    let globalPage = 1;

    for (let documentIndex = 0; documentIndex < sources.length; documentIndex += 1) {
      const source = sources[documentIndex];
      const sourceBytes = bytesFromBase64(source?.pdf);
      if (!sourceBytes.length) {
        throw new Error(`The original PDF “${source?.name || `Document ${documentIndex + 1}`}” is empty.`);
      }
      let sourceDocument;
      try {
        const readable = isProtectedPdf(Buffer.from(sourceBytes).toString('latin1'))
          ? await unlockPdf(sourceBytes)
          : sourceBytes;
        sourceDocument = await PDFDocument.load(readable, { ignoreEncryption: false });
      } catch (err) {
        throw new Error(`The original PDF “${source?.name || `Document ${documentIndex + 1}`}” could not be read: ${err.message}`);
      }
      const pageIndices = sourceDocument.getPageIndices();
      if (Number(source?.page_count) > 0 && Number(source.page_count) !== pageIndices.length) {
        throw new Error(`The original PDF “${source?.name || `Document ${documentIndex + 1}`}” has a page count that does not match the signing session.`);
      }
      const firstGlobalPage = globalPage;
      if (withDocument) {
        const copied = await output.copyPages(sourceDocument, pageIndices);
        copied.forEach((page, localIndex) => {
          output.addPage(page);
          pageMap[firstGlobalPage + localIndex] = { page, documentIndex, localPage: localIndex + 1 };
        });
      }
      globalPage += pageIndices.length;
      documents.push({
        name: String(source?.name || `Document ${documentIndex + 1}`),
        pageCount: pageIndices.length,
        firstPage: firstGlobalPage
      });
    }

    const serverKey = String(session?.serverFinalization?.publickey || '').trim();
    const completionDate = serverKey && verifyServerAttestation(this.app, session, serverKey)
      ? validDate(session?.serverFinalization?.finalized_at)
      : null;
    output.setTitle(withDocument ? 'SaitoSign — Signed Document' : 'SaitoSign — Certificate of Completion');
    output.setSubject(withCertificate ? 'Electronic signature records' : 'Signed document');
    output.setCreator('SaitoSign');
    output.setProducer('SaitoSign with pdf-lib');
    if (completionDate) {
      output.setCreationDate(completionDate);
      output.setModificationDate(completionDate);
    }

    if (withDocument) {
      this.drawFields(pageMap, actions, session?.users || [], signatureFont, regular, completionDate);
      this.drawFingerprint(pageMap, session, regular, completionDate, timeZone);
    }
    if (!withCertificate) {
      return output.save({ useObjectStreams: false });
    }
    this.drawCover(output, { documents, actions, users: session?.users || [], completionDate, timeZone, regular, bold, italic });
    this.drawAppendix(output, { documents, actions, users: session?.users || [], session, signatureFont, regular, bold, completionDate, timeZone });
    return output.save({ useObjectStreams: false });
  }

  async loadSignatureFont() {
    if (!signatureFontPromise) {
      signatureFontPromise = loadSignatureFontBytes().catch((err) => {
        signatureFontPromise = null;
        throw err;
      });
    }
    return signatureFontPromise;
  }

  drawCover(document, data) {
    const page = document.addPage([612, 792]);
    const { documents, actions, users, completionDate, timeZone, regular, bold, italic } = data;
    const margin = 52;
    let y = 718;
    drawText(page, 'Certificate of Completion', {
      x: margin, y, size: 22, font: bold, color: rgb(0.08, 0.14, 0.22)
    });
    y -= 38;
    y = drawParagraph(page,
      'SaitoSign recorded the electronic signatures listed below. Keep this certificate with the signed document.',
      margin, y, 508, regular, 11, 16, rgb(0.2, 0.24, 0.3));
    y -= 14;
    drawText(page, 'Signing summary', { x: margin, y, size: 14, font: bold, color: rgb(0.08, 0.14, 0.22) });
    y -= 25;

    const headers = ['Signer', 'Documents signed', 'Status', 'Fields'];
    const widths = [150, 180, 74, 106];
    let x = margin;
    headers.forEach((label, index) => {
      drawText(page, label, { x, y, size: 9, font: bold, color: rgb(0.2, 0.24, 0.3) });
      x += widths[index];
    });
    page.drawLine({ start: { x: margin, y: y - 7 }, end: { x: 560, y: y - 7 }, thickness: 0.8, color: rgb(0.72, 0.76, 0.8) });
    y -= 25;

    const summaryRows = users.map((user, index) => {
      const mine = actions.filter((action) => action.user === index);
      const docs = new Set(mine.map((action) => documentForPage(documents, action.page)?.name).filter(Boolean));
      return {
        signer: String(user?.name || user?.email || `Signer ${index + 1}`),
        email: String(user?.email || ''),
        documents: [...docs].join(', ') || 'Unavailable',
        status: mine.some((action) => action.type === 'signature' || action.type === 'initial') ? 'Completed' : 'N/A',
        fields: [['signature', 'signature', 'signatures'], ['initial', 'initial', 'initials']].map(([type, one, many]) => { const n = mine.filter((action) => action.type === type).length; return n ? `${n} ${n === 1 ? one : many}` : ''; }).filter(Boolean).join(', ')
      };
    }).filter((row, index) => actions.some((action) => action.user === index));

    if (!summaryRows.length) {
      drawText(page, 'No signer details are available.', { x: margin, y, size: 10, font: italic, color: rgb(0.35, 0.38, 0.42) });
      y -= 22;
    }
    summaryRows.forEach((row) => {
      const cells = [`${row.signer}${row.email ? `\n${row.email}` : ''}`, row.documents, row.status, row.fields];
      x = margin;
      const rowTop = y;
      cells.forEach((value, index) => {
        drawWrappedText(page, value, x, rowTop, widths[index] - 8, regular, 9, 12, 2, rgb(0.18, 0.2, 0.24));
        x += widths[index];
      });
      y -= 38;
      // QA 21 Dec: midway between the rows; at y + 7 it cut through the next name.
      page.drawLine({ start: { x: margin, y: y + 16 }, end: { x: 560, y: y + 16 }, thickness: 0.35, color: rgb(0.86, 0.87, 0.89) });
    });

    y -= 10;
    drawText(page, `Documents: ${documents.length}`, { x: margin, y, size: 10, font: regular, color: rgb(0.18, 0.2, 0.24) });
    y -= 17;
    const completedLabel = completionDate
      ? `${completionDate.toISOString()} (${formatTime(completionDate)})`
      : UNAVAILABLE_TIME;
    drawText(page, `Session completion: ${completedLabel}`, { x: margin, y, size: 10, font: regular, color: rgb(0.18, 0.2, 0.24) });
    if (completionDate && timeZone) {
      y -= 15;
      drawText(page, `Local time (${timeZone}): ${formatTime(completionDate, timeZone)}`, { x: margin, y, size: 10, font: regular, color: rgb(0.18, 0.2, 0.24) });
    }
    y -= 34;
    y = drawParagraph(page,
      'This certificate covers only the people listed above. If the document is changed or signed later in another program, the fingerprint printed on it still belongs to the version signed here. The original PDFs and the cryptographic records are in the SaitoSign evidence package (ZIP), which can be downloaded from the signing page.',
      margin, y, 508, italic, 9, 13, rgb(0.4, 0.42, 0.46));
    return page;
  }

  // One small line at the foot of each signed page. It names the version that
  // was signed, because the page may be edited later in another program.
  drawFingerprint(pageMap, session, regular, completionDate, timeZone) {
    const hash = String(session?.hash || '').trim();
    if (!hash) return;
    const day = completionDate
      ? completionDate.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: timeZone || 'UTC' })
      : '';
    const text = `SaitoSign - fingerprint of the version signed${day ? ` ${day}` : ''}: ${hash}`;
    pageMap.filter(Boolean).forEach(({ page }) => {
      const key = PDFName.of(LINE_COUNT);
      const count = page.node.get(key);
      const earlier = count instanceof PDFNumber ? Math.min(5, Math.max(0, count.asNumber())) : 0;
      page.node.set(key, PDFNumber.of(earlier + 1));
      onVisiblePage(page, (width) => {
        const size = Math.min(6, (6 * (width - 40)) / regular.widthOfTextAtSize(text, 6));
        drawText(page, text, {
          x: (width - regular.widthOfTextAtSize(text, size)) / 2,
          y: 8 + earlier * 7,
          size,
          font: regular,
          color: rgb(0.35, 0.38, 0.42)
        });
      });
    });
  }

  drawFields(pageMap, actions, users, signatureFont, regular, completionDate = null) {
    for (const action of actions) {
      const mapped = pageMap[Number(action.page)];
      if (!mapped) continue;
      const page = mapped.page;
      onVisiblePage(page, (pageWidth, pageHeight) => {
        const x = clamp(Number(action.x), 0, 1) * pageWidth;
        const top = clamp(Number(action.y), 0, 1) * pageHeight;
        const width = clamp(Number(action.width), 0, 1) * pageWidth;
        const height = clamp(Number(action.height), 0, 1) * pageHeight;
        if (width <= 0 || height <= 0) return;
        const user = users[action.user];
        const name = String(user?.name || user?.email || 'Signer');
        const value = action.type === 'signature'
          ? name
          : action.type === 'initial'
            ? initials(name)
            : action.type === 'date'
              // QA (decision with David): the process is time-stamped once,
              // when signing is complete; Date boxes show that time.
              ? (completionDate ? formatTime(completionDate) : 'Dated on completion')
              : '';
        if (!value) return;
        drawTextFit(page, value, {
          x: x + 2,
          y: pageHeight - top - height + Math.max(1, height * 0.12),
          width: Math.max(1, width - 4),
          height: Math.max(1, height - 2),
          font: action.type === 'signature' ? signatureFont : regular,
          maxSize: action.type === 'signature' ? height * 0.72 : height * 0.48,
          minSize: 5,
          color: rgb(0.08, 0.12, 0.2)
        });
      });
    }
  }

  drawAppendix(document, data) {
    const { documents, actions, users, session, signatureFont, regular, bold, completionDate, timeZone } = data;
    let page = null;
    let y = 0;
    const margin = 48;
    const newPage = (title = false) => {
      page = document.addPage([612, 792]);
      y = 744;
      if (title) {
        drawText(page, 'Electronic Signature Records', {
          x: margin, y, size: 17, font: bold, color: rgb(0.08, 0.14, 0.22)
        });
        y -= 32;
        drawText(page, 'Individual field records, grouped by original document and signing order.', {
          x: margin, y, size: 9, font: regular, color: rgb(0.34, 0.37, 0.41)
        });
        y -= 26;
      }
    };
    newPage(true);

    const grouped = documents.map((doc, index) => ({
      doc,
      index,
      actions: actions.filter((action) => {
        const source = documentForPage(documents, action.page);
        return source === doc;
      }).sort((left, right) => Number(left.user) - Number(right.user) || Number(left.page) - Number(right.page) || Number(left.id) - Number(right.id))
    }));
    grouped.forEach(({ doc, actions: documentActions }) => {
      if (y < 90) newPage(true);
      drawText(page, doc.name, { x: margin, y, size: 12, font: bold, color: rgb(0.12, 0.17, 0.24) });
      y -= 22;
      if (!documentActions.length) {
        drawText(page, 'No signature, initial or timestamp fields were recorded for this document.', {
          x: margin, y, size: 9, font: regular, color: rgb(0.35, 0.38, 0.42)
        });
        y -= 20;
      }
      documentActions.forEach((action) => {
        const user = users[action.user] || {};
        const name = String(user.name || user.email || `Signer ${Number(action.user) + 1}`);
        const actionType = action.type === 'initial' ? 'Initial' : action.type === 'date' ? 'Timestamp' : 'Signature';
        const originalPage = Number(action.page) - doc.firstPage + 1;
        const reference = `${signerEvidencePath(users, Number(action.user))}signatures.json — action ${action.id}`;
        const emailProof = emailEvidence(this.app, user).find((entry) => entry.valid && entry.returned);
        const lines = [
          `Signer name (as recorded): ${name}`,
          `Email: ${String(user.email || 'Unavailable')}${emailProof ? ` (confirmed by email; record signed by SaitoSign server ${emailProof.serverKey})` : ' (not confirmed)'}`,
          `Public key: ${String(user.publickey || 'Unavailable')}`,
          `Original page: ${originalPage}   Field type: ${actionType}`,
          `Document completed: ${completionDate ? `${timeZone ? `${formatTime(completionDate, timeZone)} / ` : ''}${formatTime(completionDate)} (${completionDate.toISOString()}, server-attested)` : UNAVAILABLE_TIME}`,
          `Cryptographic record: ${reference}`
        ];
        const height = 108;
        if (y - height < 44) newPage(true);
        page.drawRectangle({
          x: margin, y: y - height + 8, width: 516, height: height - 4,
          borderColor: rgb(0.82, 0.84, 0.87), borderWidth: 0.6, color: rgb(0.985, 0.987, 0.99)
        });
        let lineY = y - 12;
        if (action.type === 'signature') {
          drawText(page, name, { x: margin + 10, y: lineY - 8, size: 16, font: signatureFont, color: rgb(0.08, 0.12, 0.2) });
          lineY -= 22;
        } else if (action.type === 'initial') {
          drawText(page, initials(name), { x: margin + 10, y: lineY - 6, size: 13, font: signatureFont, color: rgb(0.08, 0.12, 0.2) });
          lineY -= 18;
        } else if (action.type === 'date') {
          drawText(page, completionDate ? formatTime(completionDate) : UNAVAILABLE_TIME, { x: margin + 10, y: lineY - 5, size: 8, font: regular, color: rgb(0.4, 0.42, 0.46) });
          lineY -= 16;
        }
        lines.forEach((line) => {
          drawWrappedText(page, line, margin + 10, lineY, 496, regular, 8, 10, 2, rgb(0.2, 0.23, 0.28));
          lineY -= 11;
        });
        y -= height + 8;
      });
      y -= 8;
    });

    const hash = String(session?.hash || '').trim();
    if (hash) {
      if (y < 80) newPage();
      drawText(page, 'Document fingerprint (also printed at the foot of each signed page)', { x: margin, y, size: 9, font: bold, color: rgb(0.2, 0.23, 0.28) });
      y -= 14;
      drawWrappedText(page, hash, margin, y, 516, regular, 8, 10, 3, rgb(0.2, 0.23, 0.28));
    }
    return page;
  }
}

async function loadSignatureFontBytes() {
  try {
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      const response = await fetch(SIGNATURE_FONT_URL);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    }
    const fs = await import(/* webpackIgnore: true */ 'node:fs/promises');
    const path = await import(/* webpackIgnore: true */ 'node:path');
    return new Uint8Array(await fs.readFile(path.resolve(__dirname, '../web/fonts', SIGNATURE_FONT_FILE)));
  } catch (err) {
    throw new Error(`The cursive signature font could not be loaded: ${err.message}`);
  }
}

function bytesFromBase64(value) {
  const clean = String(value || '').replace(/\s/g, '');
  if (typeof atob === 'function') {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  return Uint8Array.from(Buffer.from(clean, 'base64'));
}

// Signature boxes are placed on the page as it is seen, so a page stored
// sideways (common with scans) or cropped needs its own coordinates.
function onVisiblePage(page, draw) {
  const { x, y, width, height } = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const matrix = {
    90: [0, 1, -1, 0, x + width, y],
    180: [-1, 0, 0, -1, x + width, y + height],
    270: [0, -1, 1, 0, x, y + height]
  }[turn] || [1, 0, 0, 1, x, y];
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix));
  if (turn === 90 || turn === 270) draw(height, width);
  else draw(width, height);
  page.pushOperators(popGraphicsState());
}

function drawParagraph(page, text, x, y, maxWidth, font, size, lineHeight, color) {
  const lines = wrapText(text, font, size, maxWidth);
  lines.forEach((line) => {
    drawText(page, line, { x, y, size, font, color });
    y -= lineHeight;
  });
  return y;
}

function drawWrappedText(page, text, x, y, maxWidth, font, size, lineHeight, maxLines = Infinity, color = rgb(0, 0, 0)) {
  const lines = wrapText(String(text || ''), font, size, maxWidth);
  const visible = lines.slice(0, maxLines);
  visible.forEach((line, index) => drawText(page, line, { x, y: y - index * lineHeight, size, font, color }));
  return visible.length * lineHeight;
}

function wrapText(text, font, size, maxWidth) {
  const lines = [];
  for (const paragraph of String(text || '').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  return lines.length ? lines : [''];
}

function drawTextFit(page, text, box) {
  const line = String(text || '');
  let size = Math.min(box.maxSize, box.height);
  while (size > box.minSize && (box.font.widthOfTextAtSize(line, size) > box.width || size > box.height)) size -= 0.5;
  drawText(page, line, { x: box.x, y: box.y, size: Math.max(box.minSize, size), font: box.font, color: box.color });
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts.map((part) => Array.from(part)[0]).join('').toUpperCase().slice(0, 6) : '—';
}

function documentForPage(documents, page) {
  const wanted = Number(page);
  return documents.find((doc) => wanted >= doc.firstPage && wanted < doc.firstPage + doc.pageCount) || null;
}

function signerEvidencePath(users, userIndex) {
  const used = new Set();
  for (let index = 0; index <= userIndex; index += 1) {
    const base = String(users[index]?.name || 'Signer')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w.-]+/g, '_')
      .replace(/^[_\.]+|[_\.]+$/g, '') || 'Signer';
    let folder = base;
    let suffix = 2;
    while (used.has(folder.toLowerCase())) folder = `${base}_${suffix++}`;
    used.add(folder.toLowerCase());
    if (index === userIndex) return `signers/${folder}/`;
  }
  return 'signers/Signer/';
}

function validDate(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
}

function clamp(value, min, max) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
}

module.exports = PDF;
