const fs = require('node:fs');
const path = require('node:path');

const dictionaries = ['sowpods', 'twl', 'fise', 'tagalog'];
const supported = options => dictionaries.includes(options?.dictionary) && Number(options.clock || 0) === 0;

function load(name) {
  if (!dictionaries.includes(name)) throw Error('Unsupported Wordblocks dictionary');
  const file = path.resolve(__dirname, '../../../../../mods/wordblocks/web/dictionaries', name, name + '.json');
  const words = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const root = Object.create(null);
  for (const entry of words) {
    if (entry.length < 2 || entry.length > 15) continue;
    let node = root;
    for (const char of entry.toUpperCase()) node = node[char] ||= Object.create(null);
    node.end = true;
  }
  return { name, words, root };
}

module.exports = { load, supported };
