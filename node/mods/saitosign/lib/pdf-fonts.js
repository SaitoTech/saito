// QA 22 Dec: the standard PDF fonts only hold Western European letters. A
// signer called 王小明 or Nguyễn could sign, but the signed PDF then could not
// be made at all. Letters a font lacks are drawn with Noto Sans instead, and
// only the pieces of Noto that the names need are loaded.
const FAMILIES = ['noto-sans', 'noto-sans-gurmukhi', 'noto-sans-devanagari', 'noto-sans-sc', 'noto-sans-kr'];
const MISSING = '?';
let catalogue = null;

function parseRanges(value) {
  return String(value).split(',').map((part) => {
    const [from, to] = part.trim().replace(/^U\+/i, '').split('-');
    return [parseInt(from, 16), parseInt(to || from, 16)];
  });
}

async function loadCatalogue() {
  if (!catalogue) {
    const fs = await import(/* webpackIgnore: true */ 'node:fs/promises');
    const { createRequire } = await import(/* webpackIgnore: true */ 'node:module');
    const path = await import(/* webpackIgnore: true */ 'node:path');
    const find = createRequire(__filename);
    // The font library needs this global to join Indian letters.
    if (!globalThis.regeneratorRuntime) {
      globalThis.regeneratorRuntime = find('regenerator-runtime');
    }
    const list = [];
    for (const family of FAMILIES) {
      const file = find.resolve(`@fontsource/${family}/unicode.json`);
      const ranges = JSON.parse(await fs.readFile(file, 'utf8'));
      Object.entries(ranges).forEach(([subset, value]) => {
        const name = `${family}-${subset.replace(/[[\]]/g, '')}-400-normal.woff`;
        list.push({ file: path.join(path.dirname(file), 'files', name), ranges: parseRanges(value) });
      });
    }
    catalogue = { fs, list };
  }
  return catalogue;
}

// Everything that will be printed is given first, so the fonts can be loaded
// before any drawing starts.
async function fallbackFonts(document, texts, bases) {
  const known = bases.map((font) => new Set(font.getCharacterSet()));
  const missing = new Set();
  texts.forEach((text) => {
    for (const letter of String(text || '')) {
      const code = letter.codePointAt(0);
      if (code > 0x20 && known.some((set) => !set.has(code))) missing.add(code);
    }
  });
  if (!missing.size) return [];
  let files;
  try {
    files = await loadCatalogue();
  } catch (err) {
    // Better a "?" in a name than no signed document.
    console.warn('SaitoSign: Noto fonts are not installed:', err?.message);
    return [];
  }
  const loaded = new Map();
  for (const code of missing) {
    if ([...loaded.values()].some((entry) => entry.codes.has(code))) continue;
    for (const { file, ranges } of files.list) {
      if (loaded.has(file) || !ranges.some(([from, to]) => code >= from && code <= to)) continue;
      try {
        // The font library fails while fine-tuning Punjabi vowel marks. Without
        // that step the letters still join and look right.
        const features = file.includes('gurmukhi') ? { mark: false, mkmk: false, abvm: false, blwm: false } : undefined;
        const font = await document.embedFont(new Uint8Array(await files.fs.readFile(file)), { subset: true, features });
        const codes = new Set(font.getCharacterSet());
        loaded.set(file, { font, codes });
        if (codes.has(code)) break;
      } catch (err) {
        console.warn('SaitoSign: font not loaded:', file, err?.message);
      }
    }
  }
  return [...loaded.values()];
}

// Stands in for a PDF font: same measuring call, and drawText below knows how
// to print it. `whole` keeps one style for the entire text (signatures).
class FontStack {
  constructor(font, fallbacks, { whole = false, plain = null } = {}) {
    this.base = { font, codes: new Set(font.getCharacterSet()) };
    this.plain = plain ? { font: plain, codes: new Set(plain.getCharacterSet()) } : null;
    this.fallbacks = fallbacks;
    this.whole = whole;
  }

  runs(value) {
    // Accents typed as separate marks are joined to their letter first.
    const text = String(value ?? '').normalize('NFC').replace(/[\u200b\ufe00-\ufe0f]/g, '');
    const has = (entry, letter) => letter === ' ' || entry.codes.has(letter.codePointAt(0));
    const letters = Array.from(text);
    const scripted = !this.whole || letters.every((letter) => has(this.base, letter));
    const order = scripted ? [this.base, ...this.fallbacks] : [...(this.plain ? [this.plain] : []), ...this.fallbacks];
    const runs = [];
    letters.forEach((letter) => {
      const last = runs[runs.length - 1];
      // Joining marks and vowel signs must stay with the letter before them.
      if (last && (letter === ' ' || (/\p{M}|\u200c|\u200d/u.test(letter) && has(last, letter)))) {
        last.text += letter;
        return;
      }
      const entry = order.find((item) => has(item, letter));
      const next = entry || order[0];
      const shown = entry ? letter : MISSING;
      if (last && last.font === next.font) last.text += shown;
      else runs.push({ font: next.font, codes: next.codes, text: shown });
    });
    return runs;
  }

  widthOfTextAtSize(text, size) {
    return this.runs(text).reduce((total, run) => total + run.font.widthOfTextAtSize(run.text, size), 0);
  }
}

function drawText(page, text, options) {
  const { font, ...rest } = options;
  if (!(font instanceof FontStack)) {
    page.drawText(text, options);
    return;
  }
  let x = rest.x;
  font.runs(text).forEach((run) => {
    page.drawText(run.text, { ...rest, x, font: run.font });
    x += run.font.widthOfTextAtSize(run.text, rest.size);
  });
}

module.exports = { FontStack, drawText, fallbackFonts };
