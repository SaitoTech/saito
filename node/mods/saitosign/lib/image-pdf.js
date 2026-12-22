const PAGE_SHORT = 612;
const PAGE_LONG = 792;

function latin(text) {
  return Uint8Array.from(text, (char) => char.charCodeAt(0) & 0xff);
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  parts.forEach((part) => {
    out.set(part, offset);
    offset += part.length;
  });
  return out;
}

// One Letter page per picture, turned to suit it, with the picture as large
// as it can be without stretching. `images` hold JPEG bytes and pixel size.
function pdfFromJpegs(images) {
  const parts = [latin('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
  const offsets = [];
  let length = parts[0].length;
  const add = (...chunks) => {
    offsets.push(length);
    const id = offsets.length;
    const body = join([latin(`${id} 0 obj\n`), ...chunks, latin('\nendobj\n')]);
    parts.push(body);
    length += body.length;
  };
  const kids = images.map((_, index) => `${3 + index * 3} 0 R`).join(' ');
  add(latin('<< /Type /Catalog /Pages 2 0 R >>'));
  add(latin(`<< /Type /Pages /Count ${images.length} /Kids [${kids}] >>`));
  images.forEach((image, index) => {
    const id = 3 + index * 3;
    const wide = image.width > image.height;
    const page = wide ? [PAGE_LONG, PAGE_SHORT] : [PAGE_SHORT, PAGE_LONG];
    const scale = Math.min(page[0] / image.width, page[1] / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    const place = [width, 0, 0, height, (page[0] - width) / 2, (page[1] - height) / 2]
      .map((number) => number.toFixed(3)).join(' ');
    const draw = latin(`q ${place} cm /Im0 Do Q`);
    add(latin(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.join(' ')}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`));
    add(
      latin(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>\nstream\n`),
      image.bytes,
      latin('\nendstream')
    );
    add(latin(`<< /Length ${draw.length} >>\nstream\n`), draw, latin('\nendstream'));
  });
  const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  parts.push(latin(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return join(parts);
}

module.exports = { pdfFromJpegs };
