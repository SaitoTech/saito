const { PDFDocument, PDFName, PDFString, PDFNumber, StandardFonts, rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const { FontStack, drawText, fallbackFonts } = require('./pdf-fonts');
const { allActionsSigned, emailEvidence, signerCompletedAt, verifyServerAttestation } = require('./auth');
const { verifyChainProof } = require('./chain-proof');
const { initials, signatureText, signerColor } = require('./box-text');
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
      hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone, timeZoneName: 'short'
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
    // One finishing time per signer, each signed by the same server.
    const finishedDates = (session?.users || []).map((user, index) => (completionDate
      ? validDate(signerCompletedAt(this.app, session, index, serverKey))
      : null));
    // Only version 2 signs the completion time itself.
    const timeSigned = Boolean(completionDate) && Number(session.serverFinalization.version) === 2;
    output.setTitle(withDocument ? 'SaitoSign — Signed Document' : 'SaitoSign — Certificate of Completion');
    output.setSubject(withCertificate ? 'Electronic signature records' : 'Signed document');
    output.setCreator('SaitoSign');
    output.setProducer('SaitoSign with pdf-lib');
    if (completionDate) {
      output.setCreationDate(completionDate);
      output.setModificationDate(completionDate);
    }

    const chain = completionDate && verifyChainProof(this.app, session) ? session.chainProof : null;
    if (withDocument) {
      this.drawFields(pageMap, session, signatureFont, regular, completionDate, chain);
      this.drawFingerprint(pageMap, session, regular, completionDate, timeZone, chain);
    }
    if (!withCertificate) {
      return output.save({ useObjectStreams: false });
    }
    this.drawCover(output, { documents, actions, users: session?.users || [], session, chain, completionDate, finishedDates, timeSigned, timeZone, regular, bold, italic });
    this.drawAppendix(output, { documents, actions, users: session?.users || [], session, finishedDates, signatureFont, regular, bold, completionDate, timeZone });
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
    let page = document.addPage([612, 792]);
    const { documents, actions, users, session, chain, completionDate, finishedDates, timeSigned, timeZone, regular, bold, italic } = data;
    const margin = 52;
    const ink = rgb(0.18, 0.2, 0.24);
    const heading = rgb(0.08, 0.14, 0.22);
    let y = 718;
    drawText(page, 'Certificate of Completion', { x: margin, y, size: 22, font: bold, color: heading });
    y -= 38;
    y = drawParagraph(page,
      'SaitoSign recorded the electronic signatures listed below. Keep this certificate with the signed document.',
      margin, y, 508, regular, 11, 16, rgb(0.2, 0.24, 0.3));
    y -= 14;

    // QA 23 Dec: what belongs to the whole document is shown once. Repeated
    // under every signer, the same time read as a mistake.
    drawText(page, 'Whole document', { x: margin, y, size: 14, font: bold, color: heading });
    y -= 22;
    const facts = [
      [documents.length === 1 ? 'Document' : 'Documents', documents.map((doc) => doc.name).join(', ')],
      ['Completed', completionDate ? bothTimes(completionDate, timeZone) : UNAVAILABLE_TIME],
      ['Fingerprint', String(session?.hash || '').trim() || 'Unavailable'],
      ...(chain ? [['Blockchain ID', chain.id.match(/.{1,64}/g).join('\n')]] : [])
    ];
    facts.forEach(([label, value]) => {
      drawText(page, label, { x: margin, y, size: 9, font: bold, color: ink });
      const used = drawWrappedText(page, value, margin + 78, y, 430, regular, 9, 12, 4, ink);
      if (label === 'Blockchain ID') addLink(page, chain.url, margin, y - used + 10, 508, used);
      y -= used + 5;
    });
    if (chain) {
      y = drawParagraph(page, 'The blockchain ID is the public entry for this document on the Saito blockchain. Click it to see the record, and to check that a PDF has not been changed.', margin + 78, y, 430, italic, 9, 12, rgb(0.4, 0.42, 0.46));
    }
    y -= 14;

    const headers = ['Signer', 'Signed', 'Finished signing'];
    const widths = [206, 92, 210];
    const drawHeaders = () => {
      drawText(page, 'Signers', { x: margin, y, size: 14, font: bold, color: heading });
      y -= 22;
      let x = margin;
      headers.forEach((label, index) => {
        drawText(page, label, { x, y, size: 9, font: bold, color: rgb(0.2, 0.24, 0.3) });
        x += widths[index];
      });
      page.drawLine({ start: { x: margin, y: y - 7 }, end: { x: 560, y: y - 7 }, thickness: 0.8, color: rgb(0.72, 0.76, 0.8) });
      y -= 24;
    };
    drawHeaders();

    const rows = users.map((user, index) => {
      const mine = actions.filter((action) => action.user === index);
      const signed = mine.filter((action) => action.type === 'signature' || action.type === 'initial').length;
      return {
        index,
        fields: mine.length,
        cells: [
          `${String(user?.name || user?.email || `Signer ${index + 1}`)}${user?.email ? `\n${user.email}` : ''}`,
          signed ? `${signed} ${signed === 1 ? 'signature' : 'signatures'}` : 'No signature needed',
          !signed ? '' : finishedDates[index] ? bothTimes(finishedDates[index], timeZone).replace(' / ', '\n') : 'Not recorded'
        ]
      };
    }).filter((row) => row.fields);
    if (!rows.length) {
      drawText(page, 'No signer details are available.', { x: margin, y, size: 10, font: italic, color: rgb(0.35, 0.38, 0.42) });
      y -= 22;
    }
    rows.forEach(({ index, cells }) => {
      if (y < 130) {
        page = document.addPage([612, 792]);
        y = 744;
        drawHeaders();
      }
      let x = margin;
      page.drawRectangle({ x: margin, y: y - 14, width: 3, height: 23, color: penColor(index) });
      cells.forEach((value, cell) => {
        drawWrappedText(page, value, cell ? x : x + 9, y, widths[cell] - (cell ? 8 : 17), regular, 9, 12, 2, ink);
        x += widths[cell];
      });
      y -= 38;
      page.drawLine({ start: { x: margin, y: y + 16 }, end: { x: 560, y: y + 16 }, thickness: 0.35, color: rgb(0.86, 0.87, 0.89) });
    });

    y -= 8;
    y = drawParagraph(page,
      `"Finished signing" is when the SaitoSign server accepted the last signature that person had to make.${timeSigned ? " These times and the completion time are covered by the server's digital signature." : ''} The colour beside each name matches the boxes on the signed document.`,
      margin, y, 508, italic, 9, 13, rgb(0.4, 0.42, 0.46));
    y -= 8;
    drawParagraph(page,
      'This certificate covers only the people listed above. If the document is changed or signed later in another program, the fingerprint printed on it still belongs to the version signed here. The original PDFs and the cryptographic records are in the SaitoSign evidence package (ZIP), which can be downloaded from the signing page.',
      margin, y, 508, italic, 9, 13, rgb(0.4, 0.42, 0.46));
    return page;
  }

  // One small line at the foot of each signed page. It names the version that
  // was signed, because the page may be edited later in another program.
  drawFingerprint(pageMap, session, regular, completionDate, timeZone, chain = null) {
    const hash = String(session?.hash || '').trim();
    if (!hash) return;
    const day = completionDate
      ? completionDate.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: timeZone || 'UTC' })
      : '';
    // Lowest line first. The blockchain line is a link to its public record.
    const lines = [
      ...(chain ? [`Saito blockchain ID (click to check): ${chain.id}`] : []),
      `SaitoSign - fingerprint of the version signed${day ? ` ${day}` : ''}: ${hash}`
    ];
    pageMap.filter(Boolean).forEach(({ page }) => {
      const key = PDFName.of(LINE_COUNT);
      const count = page.node.get(key);
      const earlier = count instanceof PDFNumber ? Math.min(10, Math.max(0, count.asNumber())) : 0;
      page.node.set(key, PDFNumber.of(earlier + lines.length));
      onVisiblePage(page, (width) => {
        lines.forEach((text, index) => {
          const size = Math.min(6, (6 * (width - 40)) / regular.widthOfTextAtSize(text, 6));
          const span = regular.widthOfTextAtSize(text, size);
          const x = (width - span) / 2;
          const y = 8 + (earlier + index) * 7;
          drawText(page, text, { x, y, size, font: regular, color: chain && index === 0 ? rgb(0.72, 0.22, 0) : rgb(0.35, 0.38, 0.42) });
          if (chain && index === 0) addLink(page, chain.url, x, y - 2, span, size + 2);
        });
      });
    });
  }

  drawFields(pageMap, session, signatureFont, regular, completionDate = null, chain = null) {
    const users = session?.users || [];
    for (const action of session?.actions || []) {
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
          ? signatureText(session, action, name)
          : action.type === 'initial'
            ? initials(name)
            : action.type === 'date'
              // QA (decision with David): the process is time-stamped once,
              // when signing is complete; Date boxes show that time.
              ? (completionDate ? formatTime(completionDate) : 'Dated on completion')
              : '';
        if (!value) return;
        // Initials are capitals only, so they can fill more of a small box.
        const short = action.type === 'signature' && value !== name.trim();
        const size = drawTextFit(page, value, {
          x: x + 2,
          y: pageHeight - top - height + (short ? height * 0.17 : Math.max(1, height * (action.type === 'signature' ? 0.2 : 0.12))),
          width: Math.max(1, width - 4),
          height: Math.max(1, height - 2),
          font: action.type === 'signature' ? signatureFont : regular,
          maxSize: action.type === 'signature' ? height * (short ? 0.95 : 0.72) : height * 0.48,
          minSize: 5,
          color: rgb(0.08, 0.12, 0.2)
        });
        // The outline fits what was written, not the box it was placed in.
        if (action.type === 'signature') {
          const baseline = pageHeight - top - height + (short ? height * 0.17 : Math.max(1, height * 0.2));
          const below = size * (short ? 0.18 : 0.27);
          page.drawRectangle({
            x,
            y: baseline - below,
            width: signatureFont.widthOfTextAtSize(value, size) + 4,
            height: below + size * 0.82,
            borderWidth: 0.5,
            borderColor: penColor(action.user),
            borderOpacity: 0.8
          });
          // Clicking a signature opens the document's blockchain record.
          if (chain) addLink(page, chain.url, x, baseline - below, signatureFont.widthOfTextAtSize(value, size) + 4, below + size * 0.82);
        }
      });
    }
  }

  drawAppendix(document, data) {
    const { documents, actions, users, finishedDates, signatureFont, regular, bold, timeZone } = data;
    let page = null;
    let y = 0;
    const margin = 48;
    const ink = rgb(0.2, 0.23, 0.28);
    const newPage = () => {
      page = document.addPage([612, 792]);
      y = 744;
      drawText(page, 'Electronic Signature Records', { x: margin, y, size: 17, font: bold, color: rgb(0.08, 0.14, 0.22) });
      y -= 22;
      drawText(page, 'One record for each signer. The time the whole document was completed is on the first page.', {
        x: margin, y, size: 9, font: regular, color: rgb(0.34, 0.37, 0.41)
      });
      y -= 30;
    };
    newPage();

    users.forEach((user, index) => {
      const mine = actions.filter((action) => Number(action.user) === index)
        .sort((left, right) => Number(left.page) - Number(right.page) || Number(left.id) - Number(right.id));
      if (!mine.length) return;
      const name = String(user?.name || user?.email || `Signer ${index + 1}`);
      const signs = mine.some((action) => action.type === 'signature' || action.type === 'initial');
      const emailProof = emailEvidence(this.app, user).find((entry) => entry.valid && entry.returned);
      const lines = [
        `Signer name (as recorded): ${name}`,
        `Email: ${String(user?.email || 'Unavailable')}${emailProof ? ` (confirmed by email; record signed by SaitoSign server ${emailProof.serverKey})` : ' (not confirmed)'}`,
        // Only a signer's key is covered by the server's seal.
        ...(signs ? [`Public key: ${String(user?.publickey || 'Unavailable')}`] : []),
        ...(signs ? [`Finished signing: ${finishedDates[index] ? `${bothTimes(finishedDates[index], timeZone)} (${finishedDates[index].toISOString()})` : 'Not recorded'}`] : []),
        `Cryptographic record: ${signerEvidencePath(users, index)}signatures.json`,
        ...mine.map((action) => {
          const doc = documentForPage(documents, action.page);
          const kind = action.type === 'initial' ? 'Initial' : action.type === 'date' ? 'Date' : 'Signature';
          return `${kind} - ${doc?.name || 'Document'}, page ${Number(action.page) - (doc?.firstPage || 1) + 1} (action ${action.id})`;
        })
      ].flatMap((line) => wrapText(line, regular, 8, 480));

      if (y < 200) newPage();
      page.drawRectangle({ x: margin, y: y - 4, width: 3, height: 18, color: penColor(index) });
      drawText(page, name, { x: margin + 12, y, size: 16, font: signatureFont, color: rgb(0.08, 0.12, 0.2) });
      // The initials a small box shows, tied here to the full name.
      const short = initials(name);
      drawText(page, `Initials: ${short}`, { x: 460, y, size: 9, font: regular, color: ink });
      y -= 18;
      lines.forEach((line) => {
        if (y < 48) newPage();
        drawText(page, line, { x: margin + 12, y, size: 8, font: regular, color: ink });
        y -= 12;
      });
      y -= 20;
    });
    return page;
  }
}

// "23 Dec, 12:32 AM PST / 08:32 AM UTC": the reader's own time first.
function bothTimes(date, timeZone) {
  return timeZone ? `${formatTime(date, timeZone)} / ${formatTime(date)}` : formatTime(date);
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
function visibleMatrix(page) {
  const { x, y, width, height } = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const matrix = {
    90: [0, 1, -1, 0, x + width, y],
    180: [-1, 0, 0, -1, x + width, y + height],
    270: [0, -1, 1, 0, x, y + height]
  }[turn] || [1, 0, 0, 1, x, y];
  return { matrix, turn, width, height };
}

// A link over an area given in the page as it is seen. Links are not moved by
// drawing operators, so sideways pages need the corners worked out.
function addLink(page, url, left, bottom, width, height) {
  if (!url) return;
  const [a, b, c, d, e, f] = visibleMatrix(page).matrix;
  const corners = [[left, bottom], [left + width, bottom + height]].map(([px, py]) => [a * px + c * py + e, b * px + d * py + f]);
  const xs = corners.map((corner) => corner[0]);
  const ys = corners.map((corner) => corner[1]);
  const { context } = page.doc;
  page.node.addAnnot(context.register(context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    Border: [0, 0, 0],
    F: 4,
    A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) }
  })));
}

function onVisiblePage(page, draw) {
  const { matrix, turn, width, height } = visibleMatrix(page);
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
  size = Math.max(box.minSize, size);
  drawText(page, line, { x: box.x, y: box.y, size, font: box.font, color: box.color });
  return size;
}

function penColor(index) {
  const hex = signerColor(index);
  return rgb(...[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255));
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
