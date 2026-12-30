const PORTRAITS = ['player1', 'player2', 'player3', 'player4', 'player5', 'player6'];
const { fitGameAvatars } = require('./../../../../lib/saito/ui/game-playerbox/fit-avatar');

class WordblocksPlayers {
	constructor(app, mod) {
		this.app = app;
		this.mod = mod;
	}

	shufflePortraits(seed) {
		let pool = PORTRAITS.slice();
		let h = 2166136261;
		let s = String(seed || 'wordblocks');
		for (let i = 0; i < s.length; i++) {
			h ^= s.charCodeAt(i);
			h = Math.imul(h, 16777619);
		}
		for (let i = pool.length - 1; i > 0; i--) {
			h ^= h << 13;
			h ^= h >>> 17;
			h ^= h << 5;
			h >>>= 0;
			let j = h % (i + 1);
			let tmp = pool[i];
			pool[i] = pool[j];
			pool[j] = tmp;
		}
		return pool;
	}

	portraitSrc(index) {
		let key = this.mod.game?.players?.[index];
		let avatar = key && this.mod.listedAvatarImage?.(key);
		if (avatar) {
			return avatar;
		}
		let custom = this.mod.game?.state?.portrait_src;
		if (Array.isArray(custom) && custom[index]) {
			return custom[index];
		}
		let order = this.shufflePortraits(this.mod.game?.id);
		let id = order[index % order.length];
		return `/wordblocks/img/players/${id}.png`;
	}

	render() {
		if (typeof document === 'undefined') {
			return;
		}
		let rail = document.getElementById('wb-rail');
		if (!rail || !this.mod.game?.players) {
			return;
		}
		let html = '';
		let ranks = this.rankings();
		for (let i = 0; i < this.mod.game.players.length; i++) {
			let n = i + 1;
			let name = this.mod.game.playerNames?.[i] || this.app.keychain.returnUsername(this.mod.game.players[i]);
			let score = this.mod.getPlayerScore(n);
			let src = this.portraitSrc(i);
			let nft = src.startsWith('data:');
			html += `
        <div class="wb-playerbox game-playerbox game-playerbox-${n}" id="game-playerbox-${n}" data-character="${nft ? 'nft' : src}">
          <div class="playerbox-character"><img class="playerbox-character-img${nft ? ' is-nft-avatar' : ''}" src="${src}" alt=""></div>
          <div class="playerbox-info">
            <div class="playerbox-name">${name}</div>
            <dl class="wb-player-stats">
              <dt>Points</dt>
              <dd class="playerscore" id="score_${n}">${score}</dd>
              <dt>Ranking</dt>
              <dd id="rank_${n}">${ranks[n] || ''}</dd>
              <dt>Last Word</dt>
              <dd id="lastword_${n}">—</dd>
            </dl>
          </div>
        </div>`;
		}
		rail.innerHTML = html;
		this.setActive(this.mod.game.target);
		this.refreshStatus();
		fitGameAvatars(rail);
		this.mod.refreshPlayerAvatars?.();
	}

	setActive(player_number) {
		if (typeof document === 'undefined') {
			return;
		}
		document.querySelectorAll('.wb-playerbox').forEach((el) => el.classList.remove('active'));
		let el = document.querySelector(`.wb-playerbox.game-playerbox-${player_number}`);
		if (el) {
			el.classList.add('active');
		}
	}

	updateBody() {}

	updateUserline() {
		this.refreshStatus();
	}

	rankings() {
		let players = this.mod.game?.players || [];
		let scored = players.map((_, i) => ({
			n: i + 1,
			score: this.mod.getPlayerScore(i + 1)
		}));
		scored.sort((a, b) => b.score - a.score || a.n - b.n);
		let ranks = {};
		let place = 1;
		scored.forEach((item, index) => {
			if (index > 0 && item.score < scored[index - 1].score) {
				place = index + 1;
			}
			ranks[item.n] = place;
		});
		return ranks;
	}

	updateIcons() {}

	refreshStatus() {
		if (typeof document === 'undefined' || !this.mod.game?.players) {
			return;
		}
		let ranks = this.rankings();
		for (let i = 1; i <= this.mod.game.players.length; i++) {
			let scoreEl = document.getElementById(`score_${i}`);
			if (scoreEl) {
				scoreEl.textContent = String(this.mod.getPlayerScore(i));
			}
			let rankEl = document.getElementById(`rank_${i}`);
			if (rankEl) {
				rankEl.textContent = String(ranks[i] || '');
			}
			let wordEl = document.getElementById(`lastword_${i}`);
			if (!wordEl) {
				continue;
			}
			let last = this.mod.getLastMove(i);
			let word = last && last.word && last.word !== '---' ? String(last.word).toUpperCase() : '—';
			wordEl.textContent = word;
			wordEl.title = word === '—' ? '' : word;
		}
	}
}

module.exports = WordblocksPlayers;
