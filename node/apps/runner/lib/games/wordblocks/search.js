// Walk maximal words along each row and column. A fixed tile consumes a
// dictionary edge, while a newly placed tile also consumes a rack letter.
function search(mod, root, rack, bag, unseen) {
  const board = structuredClone(mod.game.board);
  const scorer = Object.create(mod);
  scorer.game = { board };
  scorer.last_played_word = [];
  const plays = new Map();
  const at = (x, y) => board[y + '_' + x];
  const occupied = cell => cell && cell.letter !== '_';
  const letterAt = (x, y) => occupied(at(x, y)) ? at(x, y).letter : '';
  const premium = (x, y) => mod.returnBonus(y + '_' + x).endsWith('W');
  const neighbors = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const isVowel = c => 'AEIOU'.includes(c);
  const total = Object.values(unseen).reduce((sum, count) => sum + count, 0);
  const unseenVowels = Object.entries(unseen).reduce((sum, [c, count]) => sum + (isVowel(c) ? count : 0), 0);
  function leaveValue(leave) {
    const draw = Math.min(7 - leave.length, bag);
    const vowels = [...leave].filter(isVowel).length + draw * unseenVowels / Math.max(1, total);
    const imbalance = Math.abs(vowels - (leave.length + draw) * 0.43);
    const duplicates = leave.length - new Set(leave).size;
    return new Set(leave).size * 0.5 - imbalance * 2 - duplicates * 2;
  }

  for (const orientation of ['horizontal', 'vertical']) {
    const horizontal = orientation === 'horizontal';
    const dx = Number(horizontal), dy = 1 - dx;
    for (let line = 1; line <= 15; line++) {
      const cells = [];
      for (let i = 0; i < 15; i++) {
        const x = horizontal ? i + 1 : line, y = horizontal ? line : i + 1;
        let prefix = '', suffix = '';
        for (let j = 1; letterAt(x - j * dy, y - j * dx); j++) prefix = letterAt(x - j * dy, y - j * dx) + prefix;
        for (let j = 1; letterAt(x + j * dy, y + j * dx); j++) suffix += letterAt(x + j * dy, y + j * dx);
        const cross = prefix || suffix;
        const anchor = mod.firstmove ? [6, 10].includes(x) && [6, 10].includes(y) :
          cross || letterAt(x - dx, y - dy) || letterAt(x + dx, y + dy);
        const legal = cross ? new Set([...rack].filter(c => mod.checkWord(prefix + c + suffix))) : null;
        cells.push({ x, y, letter: letterAt(x, y), anchor, cross, legal });
      }

      for (let start = 0; start < cells.length; start++) {
        if (cells[start - 1]?.letter) continue;
        let needed = 0, reachable = false;
        for (const c of cells.slice(start)) {
          if (!c.letter && ++needed > rack.length) break;
          if (c.anchor) { reachable = true; break; }
        }
        if (!reachable) continue;
        const placed = [];
        function recordPlay(word, leave) {
          const first = placed[0], last = placed.at(-1);
          // Submit the minimal span so hooks touch their fixed prefix/suffix.
          const touches = mod.firstmove ? placed.some(p => cells[p].anchor) :
            cells[first - 1]?.letter || cells[last + 1]?.letter || cells.slice(first, last + 1).some(c => c.cross);
          if (!touches) return;
          const key = placed.map(p => cells[p].y + '_' + cells[p].x + word[p - start]).sort().join(',');
          if (plays.has(key)) return;
          const { x, y } = cells[first];
          const span = word.slice(first - start, last - start + 1);
          const points = scorer.scorePlay(span, 1, orientation, x, y);
          if (points <= 1) return;
          const exposed = new Set();
          for (const p of placed) {
            for (const [a, b] of neighbors) {
              const nx = cells[p].x + a, ny = cells[p].y + b;
              if (at(nx, ny)?.letter === '_' && premium(nx, ny)) exposed.add(ny + '_' + nx);
            }
          }
          const goingOut = !leave.length && !bag;
          const finalScore = points + mod.game.score[mod.game.player - 1];
          const finishesAhead = goingOut && finalScore >= Math.max(...mod.game.score);
          const score = points + (bag ? leaveValue(leave) : -leave.length) - exposed.size * 2 + (finishesAhead ? 100 : 0);
          plays.set(key, { action: { type: 'place', word: span, x, y, orientation }, score,
            consequences: { word, points, rackLeave: leave, exposedWordBonuses: [...exposed], goingOut,
              wordsScored: scorer.last_played_word[0].play.map(w => w.word) } });
        }
        function visit(i, node, word, leave) {
          if (node.end && placed.length && !cells[i]?.letter) recordPlay(word, leave);
          const c = cells[i];
          if (!c) return;
          if (c.letter) {
            if (node[c.letter]) visit(i + 1, node[c.letter], word + c.letter, leave);
            return;
          }
          for (const letter of new Set(leave)) {
            if (!node[letter] || (c.legal && !c.legal.has(letter))) continue;
            const slot = at(c.x, c.y);
            slot.letter = letter;
            placed.push(i);
            visit(i + 1, node[letter], word + letter, leave.replace(letter, ''));
            placed.pop();
            slot.letter = '_';
          }
        }
        visit(start, root, '', rack);
      }
    }
  }

  const ranked = [...plays.values()].sort((a, b) => b.score - a.score);
  const choices = ranked.slice(0, 12);
  if (ranked.length) {
    for (const value of [c => c.points, c => leaveValue(c.rackLeave), c => -c.exposedWordBonuses.length]) {
      const best = ranked.reduce((a, b) => value(b.consequences) > value(a.consequences) ? b : a);
      if (!choices.includes(best)) choices.push(best);
    }
  }
  if (bag && rack.length) {
    // Seven tiles give at most 127 nonempty discard subsets.
    let best;
    for (let mask = 1; mask < 2 ** rack.length; mask++) {
      let tiles = '', leave = '';
      for (let i = 0; i < rack.length; i++) {
        if (mask & (1 << i)) tiles += rack[i]; else leave += rack[i];
      }
      if (tiles.length > bag) continue;
      const score = leaveValue(leave) - 2 + tiles.length / 10;
      if (!best || score > best.score) best = { action: { type: 'discard', tiles }, score,
        consequences: { rackLeave: leave, draw: tiles.length, points: 0 } };
    }
    if (best) choices.push(best);
  } else if (!choices.length) choices.push({ action: { type: 'pass' }, score: 0 });
  return choices;
}

module.exports = search;
