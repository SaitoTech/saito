// Shows web/legal/<name>-<version>.md as a page. Server only.
const { VERSIONS } = require('./legal');

const TITLES = { terms: 'SaitoSign Terms of Use', privacy: 'SaitoSign Privacy Policy' };

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function inline(text) {
  return escapeHTML(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[PRIVACY POLICY LINK\]/g, '<a href="/saitosign/privacy">saitosign/privacy</a>')
    .replace(/\[[A-Z ]+\]/g, (blank) => `<mark>${blank}</mark>`);
}

function render(source) {
  const html = [];
  let open = '';
  const block = (kind) => {
    if (open === kind) return;
    html.push({ list: '</ul>', box: '</div>', table: '</table></div>' }[open] || '', { list: '<ul>', box: '<div class="box">', table: '<div class="wide"><table>' }[kind] || '');
    open = kind;
  };
  source.split('\n').forEach((line) => {
    if (!line.trim()) return;
    if (line.startsWith('- ')) { block('list'); html.push(`<li>${inline(line.slice(2))}</li>`); return; }
    if (line.startsWith('!! ')) { const first = open !== 'box'; block('box'); html.push(first ? `<h2>${inline(line.slice(3))}</h2>` : `<p>${inline(line.slice(3))}</p>`); return; }
    if (line.startsWith('| ')) {
      const cell = open === 'table' ? 'td' : 'th';
      block('table');
      html.push(`<tr>${line.replace(/^\| | \|$/g, '').split(' | ').map((text) => `<${cell}>${inline(text)}</${cell}>`).join('')}</tr>`);
      return;
    }
    block('');
    const numbered = /^(\d+\.\d+) (.*)$/.exec(line);
    if (line.startsWith('# ')) html.push(`<h1>${inline(line.slice(2))}</h1>`);
    else if (line.startsWith('## ')) html.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (numbered) html.push(`<p class="clause"><span>${numbered[1]}</span>${inline(numbered[2])}</p>`);
    else html.push(`<p>${inline(line).replace(/ \| /g, '<br>')}</p>`);
  });
  block('');
  return html.join('\n');
}

function legalPage(name, version = '') {
  const fs = require('fs');
  const path = require('path');
  const wanted = String(version || VERSIONS[name] || '');
  const file = path.join(__dirname, '..', 'web', 'legal', `${name}-${wanted}.md`);
  if (!TITLES[name] || !/^\d+\.\d+$/.test(wanted) || !fs.existsSync(file)) return null;
  const source = fs.readFileSync(file, 'utf8');
  const draft = /\[(?!PRIVACY POLICY LINK)[A-Z ]+\]/.test(source) ? '<p class="draft">Draft for testing. The highlighted parts still have to be filled in.</p>' : '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${TITLES[name]}</title>
<style>body{margin:0;background:#0a0a0a;color:#f2f0ed;font:17px/1.55 Arial,Helvetica,sans-serif}main{max-width:760px;margin:6vh auto;padding:0 24px 60px}h1{font-size:30px;line-height:1.2}h2{font-size:20px;margin:34px 0 10px}a{color:#ff7a3d}p{margin:0 0 12px}ul{margin:0 0 14px;padding-left:66px}.brand{font-weight:bold;font-size:20px}.brand span{color:#f54900}.clause{padding-left:44px;position:relative}.clause span{position:absolute;left:0;color:#aaa}.box{border:1px solid #f54900;border-radius:8px;padding:18px 20px 8px;margin:22px 0}.box h2{margin-top:0}.wide{overflow-x:auto;margin:0 0 16px}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:9px 12px 9px 0;border-bottom:1px solid #444}mark{background:#5a4300;color:#ffe08a;padding:0 3px}.draft{background:#5a4300;color:#ffe08a;padding:10px 14px;border-radius:6px}</style></head>
<body><main><p class="brand">Saito<span>Sign</span></p>${draft}${render(source)}</main></body></html>`;
}

module.exports = { legalPage };
