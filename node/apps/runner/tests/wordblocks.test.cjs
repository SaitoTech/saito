const { test } = require('node:test');
const assert = require('node:assert/strict');
const Wordblocks = require('../../../mods/wordblocks/wordblocks');
const Runner = require('../lib/games/wordblocks');
const { requestFor } = require('../lib/providers/decision-format');

// Exercise the game module and move queue, replacing wallet/network sends.
function seat(player, rack, bag = 0) {
  const mod = Object.create(Wordblocks.prototype);
  Object.assign(mod, {
    name: 'Wordblocks', moves: [], endmoves: [], last_played_word: [], tilesToHighlight: [],
    app: { HEADLESS: true, options: {}, keychain: { returnUsername: x => x } },
    updateStatus() {}, setPlayerActive() {}, startClock() {}, updateLog() {},
    saveGame() {}, playerbox: { setActive() {} }
  });
  mod.game = { id: 'match', players: ['one', 'two'], player, target: 1, step: { game: 10 },
    options: { dictionary: 'twl' }, queue: [], deck: [] };
  const cards = mod.returnDeck();
  const ids = Object.keys(cards);
  const hand = [...rack].map(c => ids.splice(ids.findIndex(id => cards[id].name === c), 1)[0]);
  mod.game.deck.push({ cards, hand, crypt: Array(bag).fill('hidden-deck-entry') });
  const runner = new Runner(mod);
  mod.initializeGame('match');
  mod.sendGameMoveTransaction = async () => { delete mod.game.runnerDraft; };
  return runner;
}

test('scores and submits the seven-tile opening, replays the opponent turn, and goes out', async () => {
  const one = seat(1, 'RETAINS'), two = seat(2, 'S');
  const m = one.mod;
  // Give player one tiles still to draw so the opening does not end the game.
  m.game.deck[0].crypt.push('hidden-deck-entry');
  const before = structuredClone(m.game);
  const first = one.current();
  assert.deepEqual(m.game, before);
  assert.ok(!JSON.stringify(requestFor(first)).includes('hidden-deck-entry'));
  assert.equal(one.current(), first);
  const move = first.choices.find(c => c.action.type === 'place' && c.consequences.rackLeave === '' &&
    two.mod.checkWord(c.consequences.word + 'S') &&
    (c.action.orientation === 'horizontal' ? c.action.x : c.action.y) + 7 <= 15);
  assert.ok(move, 'shortlist includes a playable seven-tile opening with a plural extension');
  const { points, word } = move.consequences;
  assert.ok(points >= 2 * (10 + 7));
  const request = JSON.stringify(requestFor(first));
  assert.doesNotMatch(request, /hidden-deck-entry|runnerDraft/);
  await assert.rejects(one.submit(first.id, 'invalid'), /Invalid choice/);
  await one.submit(first.id, move.id);
  assert.equal(one.current(), null);
  assert.equal(m.game.score[0], points);
  assert.deepEqual(m.game.deck[0].hand, []);
  assert.ok(m.game.turn.includes('DEAL\t1\t1\t1'));
  const place = m.game.turn.find(cmd => cmd.startsWith('place\t'));
  for (const s of [one, two]) {
    s.mod.game.queue.push(place);
    await s.mod.handleGameLoop();
    assert.deepEqual(s.mod.game.score, [points, 0]);
    assert.equal(s.mod.game.target, 2);
  }
  assert.deepEqual(m.game.board, two.mod.game.board);
  const next = two.current();
  const extension = next.choices.find(c => c.consequences?.word === word + 'S');
  assert.ok(extension);
  assert.equal(extension.action.word, 'S');
  await two.submit(next.id, extension.id);
  assert.equal(two.mod.game.turn[0], 'gameover');
  assert.ok(two.mod.game.turn.some(cmd => cmd.startsWith('place\tS\t2\t')));
  assert.equal(two.mod.game.score[1], extension.consequences.points);
});

test('discards only drawable tiles and passes when the bag is empty', async () => {
  const r = seat(1, 'Q', 1);
  const first = r.current();
  assert.deepEqual(first.choices.map(c => c.action), [{ type: 'discard', tiles: 'Q' }]);
  r.mod.game.step.game++;
  await assert.rejects(r.submit(first.id, '0'), /Stale decision/);
  await r.submit(r.current().id, '0');
  assert.ok(r.mod.game.turn.includes('discard_tiles\t1\tQ'));
  r.mod.game.queue.push(r.mod.game.turn.at(-1));
  await r.mod.handleGameLoop();
  assert.deepEqual(r.mod.game.runnerDiscarded, { Q: 1 });
  const stuck = seat(1, 'Q');
  const pass = stuck.current();
  assert.equal(pass.choices[0].action.type, 'pass');
  await stuck.submit(pass.id, '0');
  assert.deepEqual(stuck.mod.game.turn, ['discard_tiles\t1\t']);
});

test('score mode matches exhaustive placements and counts perpendicular words', () => {
  const r = seat(1, 'S');
  const m = r.mod;
  r.strategy = 'score';
  // CAT and AA already cross at AT. Adding S can form CATS and AS together.
  for (const [slot, letter] of Object.entries({ '6_4': 'C', '6_5': 'A', '6_6': 'T', '5_6': 'A', '5_7': 'A' })) {
    m.game.board[slot] = { letter, fresh: 0 };
  }
  m.firstmove = 0;
  // An independent one-tile oracle tries every empty square in both directions.
  let best = 0;
  for (let y = 1; y <= 15; y++) {
    for (let x = 1; x <= 15; x++) {
      const cell = m.game.board[y + '_' + x];
      if (cell.letter !== '_') continue;
      cell.letter = 'S';
      for (const orientation of ['horizontal', 'vertical']) {
        if (m.expandWord(y, x, orientation).word.length < 2) continue;
        best = Math.max(best, m.scorePlay('S', 1, orientation, x, y));
      }
      cell.letter = '_';
    }
  }
  const d = r.current();
  assert.equal(Math.max(...d.choices.map(c => c.score)), best);
  assert.ok(d.choices.some(c => c.consequences.wordsScored.length > 1));
});

test('a saved draft resends without scoring or removing tiles twice', async () => {
  const r = seat(1, 'CAT', 4), m = r.mod;
  let checkpoint;
  m.saveGame = () => { if (m.game.runnerDraft) checkpoint = structuredClone(m.game); };
  m.sendGameMoveTransaction = async () => { throw Error('offline'); };
  const d = r.current();
  await assert.rejects(r.submit(d.id, d.choices.find(c => c.action.type === 'place').id), /offline/);
  const resumed = seat(1, 'CAT', 4);
  resumed.mod.game = checkpoint;
  resumed.mod.initializeGame(checkpoint.id);
  assert.equal(resumed.current(), null);
  const { score, deck, runnerDraft } = structuredClone(checkpoint);
  await resumed.sendDraft();
  assert.deepEqual(resumed.mod.game.turn, runnerDraft);
  assert.deepEqual(resumed.mod.game.score, score);
  assert.deepEqual(resumed.mod.game.deck, deck);
});

test('Jev selects a locally generated placement by ID', async t => {
  const r = seat(1, 'CAT', 1), d = r.current();
  const Jev = require('../lib/providers/jev');
  const provider = new Jev({ apiKey: 'test-only' });
  let chosen;
  t.mock.method(global, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    const entries = Object.entries(body.questions.move.criteria);
    assert.ok(entries.length > 1);
    assert.equal(body.state.observation.tilesInBag, 1);
    assert.ok(!options.body.includes('hidden-deck-entry'));
    chosen = entries.find(([, c]) => c.action.type === 'place')[0];
    return Response.json({ answers: { move: { type: 'choice', choice: chosen } } });
  });
  const result = await provider.choose(d);
  await r.submit(d.id, result);
  assert.equal(r.mod.game.score[0], d.choices.find(c => c.id === chosen).consequences.points);
});
