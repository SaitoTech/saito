const GameTemplate = require('../../../../../lib/templates/gametemplate');
const { decision, selected, hasPending } = require('../../decision');
const dictionary = require('./dictionary');
const search = require('./search');

class WordblocksRunner {
  constructor(mod, strategy = 'strategic') {
    this.strategy = strategy;
    this.mod = mod;
    // The game interleaves these three jQuery paint calls with move logic.
    // A runner process owns a single seat and does not render a board.
    const tileView = { html() {}, addClass() {}, removeClass() {} };
    global.$ ||= () => tileView;
    global.salert ||= () => {};
    // Only Wordblocks' board methods need the active-board path. The framework's
    // transaction and network handlers must keep using their headless paths.
    for (const name of ['initializeGame', 'handleGameLoop', 'addScoreToPlayer']) {
      const native = mod[name].bind(mod);
      mod[name] = (...args) => {
        const active = mod.gameBrowserActive;
        mod.gameBrowserActive = () => true;
        try { return native(...args); }
        finally { mod.gameBrowserActive = active; }
      };
    }
    mod.updateStatusWithTiles = message => mod.updateStatus(message);
    for (const name of ['enableEvents', 'animatePlay', 'paintBoard', 'refreshPlayerScore', 'addTile']) mod[name] = () => {};
    mod.endTurn = GameTemplate.prototype.endTurn.bind(mod);

    // This version of scoreWord and expandWord assigns these scratch
    // variables as browser globals. Scoring runs synchronously per seat.
    global.boardslot ??= '';
    global.touchesWord ??= 0;

    const initialize = mod.initializeGame.bind(mod);
    mod.initializeGame = id => {
      const options = mod.game.options;
      if (!dictionary.supported(options)) throw Error('Wordblocks requires a supported dictionary and no turn clock');
      if (this.lexicon?.name !== options.dictionary) {
        this.lexicon = dictionary.load(options.dictionary);
        mod.wordlist = this.lexicon.words;
        const valid = new Set(mod.wordlist);
        mod.checkWord = word => valid.has(word.toLowerCase());
      }
      this.cached = null;
      mod.firstmove = 1;
      initialize(id);
    };

    // Wordblocks uses the old spelling when the losing seat finishes locally.
    mod.receiveGameoverTransaction = (...args) => mod.receiveGameOverTransaction(...args);
    const handle = mod.handleGameLoop.bind(mod);
    mod.handleGameLoop = (...args) => {
      const [command, , tiles] = (mod.game.queue.at(-1) || '').split('\t');
      if (command === 'discard_tiles' && tiles) {
        const counts = mod.game.runnerDiscarded ||= {};
        for (const c of tiles) counts[c] = (counts[c] || 0) + 1;
      }
      return handle(...args);
    };
  }

  current() {
    const m = this.mod, g = m.game, deck = g?.deck?.[0];
    if (!deck?.hand?.length || !g.board || !this.lexicon || g.over || g.gameover_sent || g.terminating || g.initializing ||
      m.halted || m.gaming_active || g.queue.length || !g.player || g.player !== g.target || g.runnerDraft || hasPending(m)) return null;
    const rack = deck.hand.map(id => deck.cards[id].name).sort().join('');
    const board = [];
    for (let y = 1; y <= 15; y++) {
      let row = '';
      for (let x = 1; x <= 15; x++) row += g.board[y + '_' + x].letter;
      board.push(row);
    }
    const key = JSON.stringify([g.id, g.step, g.player, g.options.dictionary, board, rack, deck.crypt.length, g.score, g.runnerDiscarded]);
    if (this.cached?.key === key) return this.cached.value;
    // returnDeck describes the public starting distribution. Never inspect
    // crypt entries, keys, or another player's rack, even with async dealing.
    const unseen = {};
    for (const { name } of Object.values(m.returnDeck())) unseen[name] = (unseen[name] || 0) + 1;
    for (const c of rack + board.join('').replaceAll('_', '')) unseen[c]--;
    for (const [c, n] of Object.entries(g.runnerDiscarded || {})) unseen[c] -= n;
    const observation = { game: m.name, phase: 'play', seat: g.player, dictionary: this.lexicon.name,
      scores: g.score, board, rack, tilesInBag: deck.crypt.length, unseenIncludingOpponentRacks: unseen };
    const choices = search(m, this.lexicon.root, rack, deck.crypt.length, unseen);
    if (this.strategy === 'score') {
      for (const choice of choices) choice.score = choice.consequences?.points || 0;
    }
    const value = decision(g.id, g.step, observation, choices);
    this.cached = { key, value };
    return value;
  }

  async submit(id, choiceId) {
    const { action } = selected(this.current(), id, choiceId);
    const m = this.mod;
    // The browser callbacks call endTurn without awaiting it. Capture their
    // finished move batch before signing so resume can resend without re-scoring.
    const endTurn = m.endTurn;
    m.endTurn = () => { m.game.runnerDraft = [...m.moves]; };
    try {
      if (action.type === 'place') m.tryPlayingWord(action.x, action.y, action.orientation, action.word);
      else if (action.type === 'discard') m.discardAndDrawTiles(action.tiles);
      else {
        m.addMove('discard_tiles\t' + m.game.player + '\t');
        m.endTurn();
      }
    } finally { m.endTurn = endTurn; }
    if (!m.game.runnerDraft) throw Error('Wordblocks rejected the selected move');
    await m.saveGame(m.game.id);
    await this.sendDraft();
  }

  async sendDraft() {
    const m = this.mod;
    m.moves = [...m.game.runnerDraft];
    await m.endTurn();
  }
}

module.exports = WordblocksRunner;
