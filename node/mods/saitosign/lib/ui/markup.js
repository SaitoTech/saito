// The "Markup" tools beside the page: strikeout, text, highlight, line, draw,
// circle and X mark. Only the person preparing the document has them. See
// lib/markup.js for how the marks become part of the PDF.
const { COLORS, HIGHLIGHT, MIN_TEXT, MAX_TEXT, DEFAULT_TEXT, LINE_HEIGHT, ASCENT, cleanMark, strokeWidth, wrapLines } = require('../markup');
const { actionsOnPage, addAction, pageSource } = require('../document');
const { pageSize, pageText } = require('./pdf-document');
const { pagePoints } = require('../box-text');

const TOOLS = [
  ['strike', 'Strikeout', 'fa-strikethrough', 'Drag across the words to strike out.'],
  ['text', 'Text', 'fa-font', 'Click where the text should start, then type.'],
  ['highlight', 'Highlight', 'fa-highlighter', 'Drag across the words to highlight.'],
  ['line', 'Line', 'fa-minus', 'Drag to draw a straight line.'],
  ['draw', 'Draw', 'fa-pen', 'Hold the button down and draw.'],
  ['ellipse', 'Circle', 'fa-circle', 'Drag around what you want to circle.'],
  ['cross', 'X mark', 'fa-xmark', 'Click on a checkbox to mark it.']
];
const CROSS_POINTS = 9;
const INITIAL_BOX = { width: 24, height: 14 };

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

let pen = null;
function measure(text, size) {
  if (!pen) pen = document.createElement('canvas').getContext('2d');
  pen.font = `${size * 10}px Arial, Helvetica, sans-serif`;
  return pen.measureText(text).width / 10;
}

// The words a drag covers, one [left, right, top, bottom, size] per line of
// text, in points. Whole words, so a price is never half struck out.
function coveredText(items, area) {
  const flat = area.bottom - area.top < 6;
  const middle = (area.top + area.bottom) / 2;
  const lines = [];
  items.forEach((item) => {
    const height = item.bottom - item.top;
    const hit = flat
      ? middle >= item.top - height * 0.25 && middle <= item.bottom + height * 0.25
      : area.top < item.bottom - height * 0.35 && area.bottom > item.top + height * 0.35;
    if (!hit) return;
    item.words.forEach(([left, right]) => {
      const seen = Math.min(right, area.right) - Math.max(left, area.left);
      if (seen <= Math.min(1.5, (right - left) / 3)) return;
      const line = lines.find((other) => Math.abs(other.base - item.base) < height * 0.4);
      if (line) {
        line.left = Math.min(line.left, left);
        line.right = Math.max(line.right, right);
        line.top = Math.min(line.top, item.top);
        line.bottom = Math.max(line.bottom, item.bottom);
      } else {
        lines.push({ left, right, top: item.top, bottom: item.bottom, base: item.base, size: item.size });
      }
    });
  });
  if (!flat || lines.length < 2) return lines;
  // A level drag means one line: the one it runs through.
  return [lines.sort((a, b) => Math.abs((a.top + a.bottom) / 2 - middle) - Math.abs((b.top + b.bottom) / 2 - middle))[0]];
}

// A mark from strokes given in points on the page.
function markFromStrokes(type, page, size, strokes, color) {
  const xs = strokes.flat().map((point) => point[0]);
  const ys = strokes.flat().map((point) => point[1]);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [width, height] = [right - left, bottom - top];
  return {
    type, page, color,
    x: left / size.width, y: top / size.height, width: width / size.width, height: height / size.height,
    strokes: strokes.map((stroke) => stroke.map(([x, y]) => [width ? (x - left) / width : 0, height ? (y - top) / height : 0]))
  };
}

class Markup {
  constructor(workspace) {
    this.ws = workspace;
    this.reset();
  }

  reset() {
    this.finishText();
    this.tool = '';
    this.selected = null;
    this.gesture = null;
    this.history = [];
    this.color = 'black';
    this.size = DEFAULT_TEXT;
  }

  get doc() { return this.ws.mod.document; }

  get editable() { return this.ws.canEdit(); }

  marks() { return Array.isArray(this.doc?.markup) ? this.doc.markup : []; }

  mark(id) { return this.marks().find((mark) => mark.id === Number(id)) || null; }

  sizeOf(page) {
    const source = pageSource(this.doc, page);
    return pageSize(source?.entry, source?.localPage) || pagePoints(this.doc, page);
  }

  root() { return document.querySelector('.saito-container > .workspace'); }

  refresh() {
    const root = this.root();
    if (root) this.ws.update(root);
  }

  // Every change goes through here, so Undo always has the state before it.
  change(edit) {
    if (!this.editable) return;
    const before = JSON.stringify(this.marks());
    this.doc.markup = this.marks();
    edit(this.doc.markup);
    this.doc.markup = this.doc.markup.map((mark, index) => {
      const clean = cleanMark(mark, index);
      return clean ? this.layout(clean) : null;
    }).filter(Boolean);
    if (JSON.stringify(this.doc.markup) !== before) {
      this.history.push(before);
      if (this.history.length > 100) this.history.shift();
      this.doc.edited = true;
    }
  }

  undo() {
    this.finishText();
    if (!this.history.length || !this.editable) return;
    this.doc.markup = JSON.parse(this.history.pop());
    this.selected = null;
    this.refresh();
  }

  add(mark) {
    const id = this.marks().reduce((max, item) => Math.max(max, item.id), 0) + 1;
    this.change((list) => list.push({ ...mark, id }));
    this.selected = this.mark(id) ? id : null;
    return this.mark(id);
  }

  // Works out the lines of a text mark. The PDF uses these same lines.
  layout(mark) {
    if (mark.type !== 'text') return mark;
    const page = this.sizeOf(mark.page);
    const room = (mark.wrap ? mark.wrap : Math.max(0.05, 0.98 - mark.x)) * page.width;
    const lines = wrapLines(mark.text, room, (text) => measure(text, mark.size));
    const width = Math.max(mark.wrap ? room : 4, ...lines.map((line) => measure(line, mark.size)));
    return { ...mark, lines, width: Math.min(1, width / page.width), height: Math.min(1, (lines.length * LINE_HEIGHT * mark.size) / page.height) };
  }

  // ---- drawing on the screen ----

  toolsHTML() {
    const button = ([id, label, icon]) => `<button type="button" data-tool="${id}" aria-pressed="${this.tool === id}" title="${label}"><i class="fa-solid ${icon}${id === 'ellipse' ? ' hollow' : ''}" aria-hidden="true"></i><span>${label}</span></button>`;
    return `
      <section class="tools-panel" aria-label="Tools">
        <p class="title">Signing</p>
        <div class="tool-grid">
          ${['signature', 'date'].map((type) => `<button type="button" data-tool="" data-box="${type}" aria-pressed="${this.boxOn(type)}"><i class="fa-solid ${type === 'date' ? 'fa-calendar-day' : 'fa-signature'}" aria-hidden="true"></i><span>${type === 'date' ? 'Date' : 'Signature'}</span></button>`).join('')}
        </div>
        <p class="title">Markup <button type="button" class="undo" data-undo-mark${this.history.length ? '' : ' disabled'} title="Undo the last change">Undo</button></p>
        <div class="tool-grid">
          ${TOOLS.map(button).join('')}
        </div>
      </section>`;
  }

  syncTools(root) {
    root.querySelectorAll('[data-tool]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.box ? this.boxOn(button.dataset.box) : button.dataset.tool === this.tool));
    });
    root.querySelector('[data-undo-mark]')?.toggleAttribute('disabled', !this.history.length);
  }

  // With no markup tool on, a click on the page places a signature or date box.
  boxOn(type) { return !this.tool && (this.ws.field_type === 'date' ? 'date' : 'signature') === type; }

  guide() { return TOOLS.find(([id]) => id === this.tool)?.[3] || ''; }

  layerHTML(page) {
    const marks = this.marks().filter((mark) => mark.page === page && mark.id !== this.editing?.id);
    if (!marks.length) return '';
    const size = this.sizeOf(page);
    const shapes = marks.map((mark) => this.shapeHTML(mark, size)).join('');
    const areas = this.editable ? marks.map((mark) => this.areaHTML(mark, size)).join('') : '';
    return `<svg class="marks" viewBox="0 0 ${size.width} ${size.height}" preserveAspectRatio="none" aria-hidden="true">${shapes}</svg>${areas}`;
  }

  shapeHTML(mark, size) {
    const [x, y, w, h] = [mark.x * size.width, mark.y * size.height, mark.width * size.width, mark.height * size.height];
    const color = COLORS[mark.color];
    if (mark.type === 'text') {
      return mark.lines.map((line, index) => `<text x="${x}" y="${y + (index * LINE_HEIGHT + ASCENT) * mark.size}" font-size="${mark.size}" fill="${color}">${escapeHTML(line)}</text>`).join('');
    }
    if (mark.type === 'ellipse') {
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="none" stroke="${color}" stroke-width="1.5"/>`;
    }
    const at = ([px, py]) => [x + px * w, y + py * h];
    if (mark.type === 'highlight') {
      return mark.strokes.map((stroke) => {
        const [[x1, y1], [x2, y2]] = [at(stroke[0]), at(stroke[stroke.length - 1])];
        return `<rect class="highlight" x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}" fill="${HIGHLIGHT}"/>`;
      }).join('');
    }
    return mark.strokes.map((stroke) => `<polyline points="${stroke.map((point) => at(point).map((n) => n.toFixed(2)).join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${strokeWidth(mark.type)}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  }

  // Something to take hold of: a thin line needs more than its own width.
  areaHTML(mark, size) {
    const pad = mark.type === 'text' ? 2 : 4;
    const left = clamp(mark.x - pad / size.width, 0, 1);
    const top = clamp(mark.y - pad / size.height, 0, 1);
    const width = mark.width + (2 * pad) / size.width;
    const height = mark.height + (2 * pad) / size.height;
    const selected = mark.id === this.selected;
    const name = TOOLS.find(([id]) => id === mark.type)[1];
    const box = `left:${(left * 100).toFixed(3)}%;top:${(top * 100).toFixed(3)}%;width:${(width * 100).toFixed(3)}%;height:${(height * 100).toFixed(3)}%`;
    const bar = selected && !this.gesture ? this.barHTML(mark, left, top, height) : '';
    const handle = selected ? '<span class="handle se" data-mark-resize></span>' : '';
    return `<div class="mark${selected ? ' selected' : ''}" data-mark-id="${mark.id}" style="${box}" role="button" tabindex="0" aria-label="${name}${mark.type === 'text' ? `: ${escapeHTML(mark.text.slice(0, 60))}` : ''}">${handle}</div>${bar}`;
  }

  barHTML(mark, left, top, height) {
    const below = top + height < 0.88;
    const place = `${below ? `top:${((top + height) * 100).toFixed(3)}%` : `bottom:${((1 - top) * 100).toFixed(3)}%`};${left < 0.5 ? `left:${(left * 100).toFixed(3)}%` : 'right:2%'}`;
    const text = mark.type === 'text' ? `
      <button type="button" data-mark-do="smaller" aria-label="Smaller text" title="Smaller text">A&minus;</button>
      <label><input type="number" data-mark-size min="${MIN_TEXT}" max="${MAX_TEXT}" step="0.5" value="${mark.size}" aria-label="Font size" title="Font size"></label>
      <button type="button" data-mark-do="larger" aria-label="Larger text" title="Larger text">A+</button>
      <button type="button" data-mark-do="edit">Edit</button>` : '';
    const colors = mark.type === 'highlight' ? '' : Object.keys(COLORS).map((name) => `<button type="button" class="color${mark.color === name ? ' on' : ''}" data-mark-color="${name}" style="--ink:${COLORS[name]}" aria-label="${name}" title="${name}"></button>`).join('');
    return `<div class="mark-bar${below ? '' : ' above'}" style="${place}">${text}${colors}
      <button type="button" data-mark-do="initials" title="Put a small signing box beside this change for each person">Add initials</button>
      <button type="button" data-mark-do="delete">Delete</button></div>`;
  }

  // ---- pointer and keyboard ----

  pick(tool) {
    this.finishText();
    this.tool = this.tool === tool ? '' : tool;
    this.selected = null;
    this.refresh();
  }

  // Each of these returns true when the event was for the markup tools.
  click(event) {
    const target = event.target;
    const tool = target.closest('[data-tool]');
    if (tool) {
      if (tool.dataset.box) this.ws.field_type = tool.dataset.box;
      this.pick(tool.dataset.tool);
      return true;
    }
    if (target.closest('[data-undo-mark]')) { this.undo(); return true; }
    const color = target.closest('[data-mark-color]');
    if (color) {
      this.color = color.dataset.markColor;
      this.change((list) => { list.find((mark) => mark.id === this.selected).color = this.color; });
      this.refresh();
      return true;
    }
    const action = target.closest('[data-mark-do]');
    if (action) { this.act(action.dataset.markDo); return true; }
    return Boolean(target.closest('.mark-bar, .mark, .mark-text') || (this.tool && target.closest('.fields')));
  }

  act(name) {
    const mark = this.mark(this.selected);
    if (!mark) return;
    if (name === 'delete') { this.remove(); return; }
    if (name === 'edit') { this.editText(mark); return; }
    if (name === 'initials') { this.addInitials(mark); return; }
    this.setSize(mark.size + (name === 'larger' ? 1 : -1));
  }

  setSize(value) {
    const size = clamp(Number(value) || DEFAULT_TEXT, MIN_TEXT, MAX_TEXT);
    this.size = size;
    this.change((list) => { list.find((mark) => mark.id === this.selected).size = size; });
    this.refresh();
  }

  changed(event) {
    const input = event.target.closest('[data-mark-size]');
    if (!input) return false;
    this.setSize(input.value);
    return true;
  }

  remove() {
    this.change((list) => { this.doc.markup = list.filter((mark) => mark.id !== this.selected); });
    this.selected = null;
    this.refresh();
  }

  key(event) {
    if (!this.editable || event.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('.saito-overlay, dialog[open]')) return;
    if (event.key === 'Escape' && (this.tool || this.selected)) { this.tool = ''; this.selected = null; this.refresh(); return; }
    if ((event.key === 'Delete' || event.key === 'Backspace') && this.selected) { event.preventDefault(); this.remove(); return; }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && this.history.length) { event.preventDefault(); this.undo(); return; }
    const focused = document.activeElement?.closest?.('[data-mark-id]');
    if (event.key === 'Enter' && focused) { this.selected = Number(focused.dataset.markId); this.refresh(); }
  }

  begin(event) {
    if (!this.editable) return false;
    if (event.target.closest('.mark-bar, .mark-text')) return true;
    if (this.editing) { this.finishText(); this.swallow = true; return true; }
    const stage = event.target.closest('.fields');
    const pageEl = stage?.closest('.pdf-page');
    const held = event.target.closest('[data-mark-id]');
    if (!stage || !pageEl || (!this.tool && !held)) {
      if (this.selected) { this.selected = null; this.refresh(); this.swallow = Boolean(stage && !event.target.closest('[data-field-id]')); return this.swallow; }
      return false;
    }
    const page = Number(pageEl.dataset.page);
    const gesture = { pointer: event.pointerId, stage, pageEl, page, size: this.sizeOf(page), box: stage.getBoundingClientRect() };
    const start = this.point(gesture, event);
    Object.assign(gesture, { start, now: start, path: [start] });
    if (held) {
      const mark = this.mark(held.dataset.markId);
      this.selected = mark.id;
      gesture.mark = { ...mark };
      gesture.resize = Boolean(event.target.closest('[data-mark-resize]'));
    }
    this.gesture = gesture;
    stage.setPointerCapture(event.pointerId);
    event.preventDefault();
    return true;
  }

  point(gesture, event) {
    return [
      clamp((event.clientX - gesture.box.left) / gesture.box.width, 0, 1) * gesture.size.width,
      clamp((event.clientY - gesture.box.top) / gesture.box.height, 0, 1) * gesture.size.height
    ];
  }

  move(event) {
    const gesture = this.gesture;
    if (!gesture || gesture.pointer !== event.pointerId) return false;
    gesture.now = this.point(gesture, event);
    gesture.moved = gesture.moved || Math.hypot(gesture.now[0] - gesture.start[0], gesture.now[1] - gesture.start[1]) > 3;
    if (gesture.mark) {
      if (gesture.moved) this.preview(gesture, this.dragged(gesture));
      return true;
    }
    if (this.tool === 'draw') gesture.path.push(gesture.now);
    const [x1, y1] = gesture.start;
    const [x2, y2] = gesture.now;
    const box = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
    if (this.tool === 'strike' || this.tool === 'highlight') {
      this.sketch(gesture, `<rect x="${box[0]}" y="${box[1] - 2}" width="${box[2]}" height="${box[3] + 4}" fill="${this.tool === 'highlight' ? HIGHLIGHT : COLORS.red}" opacity=".25"/>`);
    } else {
      const mark = this.drawn(gesture);
      this.sketch(gesture, mark ? this.shapeHTML(mark, gesture.size) : '');
    }
    return true;
  }

  sketch(gesture, html) {
    let svg = gesture.pageEl.querySelector('svg.sketch');
    if (!svg) {
      gesture.pageEl.insertAdjacentHTML('beforeend', `<svg class="marks sketch" viewBox="0 0 ${gesture.size.width} ${gesture.size.height}" preserveAspectRatio="none"></svg>`);
      svg = gesture.pageEl.querySelector('svg.sketch');
    }
    svg.innerHTML = html;
  }

  // The mark being held, where the pointer has taken it.
  dragged(gesture) {
    const mark = gesture.mark;
    const dx = (gesture.now[0] - gesture.start[0]) / gesture.size.width;
    const dy = (gesture.now[1] - gesture.start[1]) / gesture.size.height;
    if (!gesture.resize) {
      return { ...mark, x: clamp(mark.x + dx, 0, Math.max(0, 1 - mark.width)), y: clamp(mark.y + dy, 0, Math.max(0, 1 - mark.height)) };
    }
    const width = clamp(mark.width + dx, 6 / gesture.size.width, 1 - mark.x);
    if (mark.type === 'text') return this.layout({ ...mark, wrap: width });
    const flat = mark.height * gesture.size.height < 1;
    return { ...mark, width, height: flat ? mark.height : clamp(mark.height + dy, 4 / gesture.size.height, 1 - mark.y) };
  }

  preview(gesture, mark) {
    this.sketch(gesture, this.shapeHTML(mark, gesture.size));
    gesture.pageEl.classList.add('moving-mark');
  }

  // A mark from what the pointer has drawn, for the tools that draw freely.
  drawn(gesture) {
    const [a, b] = [gesture.start, gesture.now];
    if (this.tool === 'line') {
      // Nearly level or upright means level or upright.
      const end = [...b];
      if (Math.abs(b[1] - a[1]) < Math.abs(b[0] - a[0]) * 0.05) end[1] = a[1];
      else if (Math.abs(b[0] - a[0]) < Math.abs(b[1] - a[1]) * 0.05) end[0] = a[0];
      return markFromStrokes('line', gesture.page, gesture.size, [[a, end]], this.color);
    }
    if (this.tool === 'draw') return markFromStrokes('draw', gesture.page, gesture.size, [gesture.path], this.color);
    if (this.tool === 'ellipse') {
      const box = markFromStrokes('ellipse', gesture.page, gesture.size, [[a, b]], this.color);
      delete box.strokes;
      return box;
    }
    return null;
  }

  end(event) {
    const gesture = this.gesture;
    if (this.swallow) { this.swallow = false; return true; }
    if (!gesture || gesture.pointer !== event.pointerId) return Boolean(event.target.closest?.('.mark-bar, .mark-text'));
    this.gesture = null;
    if (gesture.stage.hasPointerCapture(event.pointerId)) gesture.stage.releasePointerCapture(event.pointerId);
    gesture.pageEl.classList.remove('moving-mark');
    gesture.pageEl.querySelector('svg.sketch')?.remove();
    if (event.type === 'pointercancel') { this.refresh(); return true; }
    if (gesture.mark) {
      if (gesture.moved) {
        const next = this.dragged(gesture);
        this.change((list) => list.splice(list.findIndex((mark) => mark.id === next.id), 1, next));
      } else if (gesture.mark.type === 'text' && event.detail === 0 && this.lastTap?.id === gesture.mark.id && Date.now() - this.lastTap.at < 450) {
        this.editText(this.mark(gesture.mark.id));
        return true;
      }
      this.lastTap = { id: gesture.mark.id, at: Date.now() };
      this.refresh();
      return true;
    }
    this.finishGesture(gesture);
    return true;
  }

  async finishGesture(gesture) {
    const { page, size, start, now } = gesture;
    if (this.tool === 'text') {
      this.newText(page, size, start);
      return;
    }
    if (this.tool === 'cross') {
      const half = CROSS_POINTS / 2;
      const [x, y] = [clamp(start[0], half, size.width - half), clamp(start[1], half, size.height - half)];
      this.add(markFromStrokes('cross', page, size, [[[x - half, y - half], [x + half, y + half]], [[x + half, y - half], [x - half, y + half]]], this.color));
      this.refresh();
      return;
    }
    if (!gesture.moved) { this.selected = null; this.refresh(); return; }
    if (this.tool !== 'strike' && this.tool !== 'highlight') {
      this.add(this.drawn(gesture));
      this.refresh();
      return;
    }
    const tool = this.tool;
    const area = { left: Math.min(start[0], now[0]), right: Math.max(start[0], now[0]), top: Math.min(start[1], now[1]), bottom: Math.max(start[1], now[1]) };
    const source = pageSource(this.doc, page);
    const items = await pageText(source?.entry, source?.localPage).catch(() => []);
    let lines = coveredText(items, area);
    if (lines.length) {
      this.size = clamp(Math.round(lines[0].size * 2) / 2, MIN_TEXT, MAX_TEXT);
    } else {
      // A scan has no text to find, so the line goes where it was drawn.
      const middle = (area.top + area.bottom) / 2;
      const half = Math.max(6, (area.bottom - area.top) / 2);
      lines = [{ left: area.left, right: area.right, top: middle - half, bottom: middle + half, base: null }];
    }
    const strokes = lines.map((line) => {
      if (tool === 'highlight') return [[line.left - 1, line.top], [line.right + 1, line.bottom]];
      const y = line.base === null ? (line.top + line.bottom) / 2 : line.base - line.size * 0.28;
      return [[line.left - 0.5, y], [line.right + 0.5, y]];
    });
    this.add(markFromStrokes(tool, page, size, strokes, this.color));
    this.refresh();
  }

  // ---- text ----

  newText(page, size, [x, y]) {
    this.selected = null;
    this.editText({ id: 0, type: 'text', page, text: '', size: this.size, color: this.color, x: clamp(x / size.width, 0, 0.97), y: clamp((y - this.size * 0.7) / size.height, 0, 0.99) });
  }

  editText(mark) {
    this.finishText();
    const pageEl = this.root()?.querySelector(`.pdf-page[data-page="${mark.page}"]`);
    if (!pageEl) return;
    this.editing = mark;
    this.refresh();
    const page = this.sizeOf(mark.page);
    const area = document.createElement('textarea');
    area.className = 'mark-text';
    area.value = mark.text;
    area.placeholder = 'Type here';
    area.setAttribute('aria-label', 'Text to add to the page');
    const fit = () => {
      const scale = pageEl.clientWidth / page.width;
      const laid = this.layout({ ...mark, text: area.value || area.placeholder });
      Object.assign(area.style, {
        left: `${mark.x * 100}%`, top: `${mark.y * 100}%`, color: COLORS[mark.color],
        fontSize: `${mark.size * scale}px`, lineHeight: LINE_HEIGHT,
        width: `${Math.min(1 - mark.x, laid.width + (mark.size * 0.8) / page.width) * 100}%`,
        height: `${laid.lines.length * LINE_HEIGHT * mark.size * scale + 2}px`
      });
    };
    area.addEventListener('input', fit);
    area.addEventListener('blur', () => this.finishText());
    area.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); this.finishText(); } });
    pageEl.appendChild(area);
    this.area = area;
    fit();
    area.focus();
  }

  finishText() {
    const { editing, area } = this;
    if (!editing) return;
    this.editing = null;
    this.area = null;
    const text = area?.value ?? '';
    area?.remove();
    if (!text.trim()) {
      if (editing.id) { this.selected = editing.id; this.remove(); } else { this.refresh(); }
      return;
    }
    if (editing.id) {
      this.change((list) => { list.find((mark) => mark.id === editing.id).text = text; });
      this.selected = editing.id;
    } else {
      this.add({ ...editing, text });
    }
    // One text at a time: the next click should not start another.
    this.tool = '';
    this.refresh();
  }

  // ---- initials ----

  // A signing box small enough to hold initials, beside the change, for each
  // person on the document.
  addInitials(mark) {
    const size = this.sizeOf(mark.page);
    const [w, h] = [INITIAL_BOX.width, INITIAL_BOX.height];
    const people = this.doc.users.length;
    const total = Math.max(1, people) * (w + 6) - 6;
    const right = (mark.x + mark.width) * size.width + 8;
    const middle = (mark.y + mark.height / 2) * size.height;
    const beside = right + total <= size.width - 6;
    const x = beside ? right : clamp(mark.x * size.width, 6, Math.max(6, size.width - total - 6));
    const y = clamp(beside ? middle - h / 2 : (mark.y + mark.height) * size.height + 4, 0, size.height - h);
    const box = (index) => ({ x: (x + index * (w + 6)) / size.width, y: y / size.height, width: w / size.width, height: h / size.height });
    this.selected = null;
    this.tool = '';
    if (!people) {
      this.ws.placeSignature(mark.page, box(0), this.root());
      return;
    }
    const key = this.ws.app.wallet?.publicKey;
    this.doc.users.forEach((user, index) => {
      const place = box(index);
      const taken = actionsOnPage(this.doc, mark.page).some((action) => action.user === index && Math.abs(action.x - place.x) < 0.01 && Math.abs(action.y - place.y) < 0.01);
      if (!taken) addAction(this.doc, { type: 'signature', user: index, page: mark.page, ...place }, key);
    });
    this.refresh();
  }
}

module.exports = { Markup, TOOLS, coveredText, markFromStrokes };
