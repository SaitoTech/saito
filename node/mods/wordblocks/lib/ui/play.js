class WordblocksPlay {
	constructor(app, mod) {
		this.app = app;
		this.mod = mod;
		this.selected = null;
		this.stack = [];
		this.typed = [];
		this.cursor = null;
		this.exchanging = false;
		this.suppressClick = false;
		this.bound = false;
		this.touchOrigin = null;
	}

	render() {
		this.renderRack(true);
		this.paintControls();
		this.refreshMove();
		this.bindAlways();
		this.bindKeyboard();
		this.bindHud();
		this.bindBoard();
		this.attachTouch();
		this.attachMinimapTouch();
		if (this.mod.game?.player && this.mod.game.player === this.mod.game.target) {
			this.enable();
		}
	}

	handLetters() {
		let deck = this.mod.game?.deck?.[0];
		if (!deck) {
			return [];
		}
		let letters = [];
		for (let i = 0; i < deck.hand.length; i++) {
			let card = deck.cards[deck.hand[i]];
			if (card) {
				letters.push(card.name);
			}
		}
		return letters;
	}

	renderRack(force) {
		let host = document.getElementById('tiles');
		if (!host || !this.mod.game?.deck?.[0]) {
			return;
		}
		let placed = Array.from(document.querySelectorAll('#gameboard .tempplacement')).map((tile) =>
			this.tileLetter(tile)
		);
		let rack = Array.from(host.querySelectorAll('.tile')).map((tile) => this.tileLetter(tile));
		let hand = this.handLetters();
		let shown = rack.concat(placed).sort().join('');
		if (!force && shown === hand.slice().sort().join('')) {
			this.rememberHand();
			this.bindRack();
			return;
		}
		let pool = hand.slice();
		let saved = this.handOrder && this.handOrder.length ? this.handOrder : rack;
		let full = [];
		saved.forEach((letter) => {
			let at = pool.indexOf(letter);
			if (at >= 0) {
				pool.splice(at, 1);
				full.push(letter);
			}
		});
		this.handOrder = full.concat(pool);
		let show = this.handOrder.slice();
		placed.forEach((letter) => {
			let at = show.indexOf(letter);
			if (at >= 0) {
				show.splice(at, 1);
			}
		});
		host.innerHTML = '';
		show.forEach((letter) => host.insertAdjacentHTML('beforeend', this.mod.returnTileHTML(letter)));
		this.bindRack();
	}

	rememberHand() {
		let rack = Array.from(document.querySelectorAll('#tiles .tile')).map((tile) => this.tileLetter(tile));
		let placed = Array.from(document.querySelectorAll('#gameboard .tempplacement')).map((tile) => ({
			letter: this.tileLetter(tile),
			home: parseInt(tile.dataset.wbHome || '', 10)
		}));
		placed.sort((a, b) => b.home - a.home);
		placed.forEach((item) => {
			let at = Number.isFinite(item.home) ? item.home : rack.length;
			rack.splice(Math.max(0, Math.min(at, rack.length)), 0, item.letter);
		});
		this.handOrder = rack;
	}

	paintControls() {
		let host = document.getElementById('wb-controls');
		if (!host) {
			return;
		}
		let bag = this.mod.game?.deck?.[0]?.crypt?.length || 0;
		let mine = this.myTurn();
		let pending = mine && (this.cursor || document.querySelector('#gameboard .tempplacement'));
		let html = '';
		if (mine && this.exchanging) {
			html = `
        <button type="button" class="wb-action" id="wb-exchange">Confirm</button>
        <button type="button" class="wb-action" id="wb-exchange-cancel">Cancel</button>
      `;
		} else if (pending) {
			html = `
        <button type="button" class="wb-action" id="wb-undo">Undo</button>
        <button type="button" class="wb-action" id="wb-rotate" hidden>Rotate</button>
        <button type="button" class="wb-action" id="wb-submit" disabled>Submit</button>
      `;
		} else {
			html = `
        <button type="button" class="wb-action" id="wb-pass" ${mine ? '' : 'disabled'}>Pass</button>
        <button type="button" class="wb-action" id="wb-exchange" ${mine && bag ? '' : 'disabled'}>Exchange</button>
        <button type="button" class="wb-action" id="wb-shuffle">Shuffle</button>
      `;
		}
		host.innerHTML = `<div class="wb-toolbar">${html}</div>`;
		this.bindControls();
	}

	renderControls() {
		this.paintControls();
		this.refreshMove();
	}

	bindAlways() {
		let shuffle = document.getElementById('wb-shuffle');
		if (shuffle && !shuffle.dataset.bound) {
			shuffle.dataset.bound = '1';
			shuffle.onclick = () => this.shuffle();
		}
	}

	bindControls() {
		this.bindAlways();
		let exchange = document.getElementById('wb-exchange');
		let pass = document.getElementById('wb-pass');
		let cancel = document.getElementById('wb-exchange-cancel');
		let undo = document.getElementById('wb-undo');
		let submit = document.getElementById('wb-submit');
		if (exchange) exchange.onclick = () => (this.exchanging ? this.confirmExchange() : this.beginExchange());
		if (pass) pass.onclick = () => this.pass();
		if (cancel) cancel.onclick = () => this.cancelExchange();
		if (undo) undo.onclick = () => this.recallAll();
		if (submit) submit.onclick = () => this.submit();
		let rotate = document.getElementById('wb-rotate');
		if (rotate) rotate.onclick = () => this.rotate();
	}

	bindRack() {
		let host = document.getElementById('tiles');
		if (!host) {
			return;
		}
		host.querySelectorAll('.tile').forEach((tile) => {
			if (tile.dataset.wbTile) {
				return;
			}
			tile.dataset.wbTile = '1';
			tile.addEventListener('pointerdown', (e) => this.pointerDown(e, tile));
		});
	}

	enable() {
		let board = document.getElementById('gameboard');
		if (board) {
			board.classList.add('active_board');
		}
		this.bindBoard();
		this.attachTouch();
		this.refreshMove();
	}

	disable() {
		let board = document.getElementById('gameboard');
		if (board) {
			board.classList.remove('active_board');
		}
	}

	bindBoard() {
		if (this.boardPointer) {
			this.releaseBoardDrag();
			return;
		}
		this.boardPointer = true;
		this.panState = 'idle';
		window.addEventListener('pointerdown', (e) => this.boardDown(e), true);
		window.addEventListener('pointermove', (e) => this.boardMove(e), true);
		window.addEventListener('pointerup', (e) => this.boardUp(e), true);
		window.addEventListener('pointercancel', (e) => this.boardUp(e), true);
		this.releaseBoardDrag();
	}

	boardDown(e) {
		if (this.panState !== 'idle' || e.button > 0 || e.isPrimary === false) {
			return;
		}
		if (this.tileDrag) {
			return;
		}
		let board = document.getElementById('gameboard');
		if (!board || board.classList.contains('game-minimap-clone')) {
			return;
		}
		if (e.target.closest && e.target.closest('button, a, input, select, textarea, #tiles, #wb-rack, #wb-dock, .wb-playerbox, .game-minimap, .game-menu, .game-zoom, #saito-header')) {
			return;
		}
		if (!e.target.closest || !e.target.closest('#gameboard')) {
			return;
		}
		let tile = e.target.closest('.tile');
		if (tile && (tile.classList.contains('tempplacement') || tile.parentElement?.id === 'tiles')) {
			return;
		}
		let slot = e.target.closest('.slot');
		let fresh = slot && slot.querySelector('.tile.tempplacement');
		let wordCell = !!(slot && !fresh && this.myTurn() && !this.exchanging);
		e.preventDefault();
		e.stopPropagation();
		let origin = this.boardOrigin(board);
		let box = board.getBoundingClientRect();
		this.panState = 'pending';
		this.gesture = {
			x: e.clientX,
			y: e.clientY,
			left: origin.left,
			top: origin.top,
			width: box.width || board.offsetWidth,
			height: box.height || board.offsetHeight,
			slot: wordCell ? slot : null,
			pointerId: e.pointerId,
			mode: 'pending'
		};
	}

	boardOrigin(board) {
		let left = parseFloat(board.style.left);
		let top = parseFloat(board.style.top);
		if (!Number.isFinite(left) || !Number.isFinite(top)) {
			let box = board.getBoundingClientRect();
			left = box.left;
			top = box.top;
		}
		return { left, top };
	}

	boardMove(e) {
		if (this.panState === 'panning') {
			document.querySelectorAll('#gameboard .slot.wb-hover').forEach((el) => el.classList.remove('wb-hover'));
		} else {
			this.previewSlot(e.clientX, e.clientY);
		}
		let gesture = this.gesture;
		if (this.panState === 'idle' || !gesture) {
			return;
		}
		if (e.pointerId != null && gesture.pointerId != null && e.pointerId !== gesture.pointerId) {
			return;
		}
		let dx = e.clientX - gesture.x;
		let dy = e.clientY - gesture.y;
		if (this.panState === 'pending' && Math.hypot(dx, dy) < 6) {
			return;
		}
		if (this.panState === 'pending') {
			this.panState = 'panning';
			gesture.mode = 'pan';
			this.clearAxis();
			let board = document.getElementById('gameboard');
			if (board) {
				board.classList.add('wb-panning');
				if (board.setPointerCapture) {
					try {
						board.setPointerCapture(e.pointerId);
					} catch (err) {}
				}
			}
		}
		e.preventDefault();
		this.panBoard(gesture.left + dx, gesture.top + dy, gesture.width, gesture.height);
	}

	boardUp(e) {
		if (this.panState === 'idle' || !this.gesture) {
			return;
		}
		if (e.pointerId != null && this.gesture.pointerId != null && e.pointerId !== this.gesture.pointerId) {
			return;
		}
		let gesture = this.gesture;
		let panning = this.panState === 'panning';
		this.panState = 'idle';
		this.gesture = null;
		let board = document.getElementById('gameboard');
		if (board) {
			board.classList.remove('wb-panning');
			if (board.hasPointerCapture && e.pointerId != null && board.hasPointerCapture(e.pointerId)) {
				try {
					board.releasePointerCapture(e.pointerId);
				} catch (err) {}
			}
		}
		if (panning) {
			if (board && this.mod.saveBoardDocumentOffset) {
				this.mod.saveBoardDocumentOffset(board);
			}
			if (this.mod.minimap) {
				this.mod.minimap.render();
			}
			return;
		}
		if (gesture.slot) {
			this.beginTyping(gesture.slot, null);
		}
	}

	panBoard(left, top, width, height) {
		let board = document.getElementById('gameboard');
		if (!board) {
			return;
		}
		let stage = this.mod.stageRect ? this.mod.stageRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
		let keep = 72;
		if (width > 0 && height > 0 && stage.width > keep * 2 && stage.height > keep * 2) {
			left = Math.max(stage.left + keep - width, Math.min(left, stage.left + stage.width - keep));
			top = Math.max(stage.top + keep - height, Math.min(top, stage.top + stage.height - keep));
		}
		if (this.mod.moveBoardTo) {
			this.mod.moveBoardTo(board, left, top);
		}
		board.style.position = 'fixed';
		board.style.left = left + 'px';
		board.style.top = top + 'px';
		board.style.margin = '0';
		board.style.right = 'auto';
		board.style.bottom = 'auto';
		board.style.transformOrigin = 'top left';
		board.style.pointerEvents = 'auto';
		board.style.zIndex = '2';
		let schedule =
			typeof window !== 'undefined' && window.requestAnimationFrame
				? window.requestAnimationFrame.bind(window)
				: (fn) => fn();
		if (this.mod.minimap && !this.mapFrame) {
			this.mapFrame = schedule(() => {
				this.mapFrame = 0;
				if (this.mod.minimap) {
					this.mod.minimap.render();
				}
			});
		}
	}

	myTurn() {
		return this.mod.game && this.mod.game.player && this.mod.game.player === this.mod.game.target;
	}

	tileLetter(tile) {
		let letter = tile.querySelector('.letter');
		return (letter ? letter.textContent : tile.textContent).trim().toUpperCase();
	}

	clearSelection() {
		document.querySelectorAll('#tiles .highlighttile, #gameboard .highlighttile').forEach((el) => {
			el.classList.remove('highlighttile');
		});
		this.selected = null;
	}

	placeOn(slot, tile) {
		let id = slot.id;
		if (!id || slot.querySelector('.tile')) {
			return;
		}
		let previous = tile.parentElement;
		if (previous && previous.id === 'tiles') {
			let index = Array.from(previous.querySelectorAll('.tile')).indexOf(tile);
			tile.dataset.wbHome = String(index);
		}
		if (previous && previous.classList.contains('slot')) {
			this.mod.game.board[previous.id].letter = '_';
			let oldBonus = previous.querySelector('.bonus');
			if (oldBonus) {
				oldBonus.style.display = '';
			}
			this.stack = this.stack.filter((slotId) => slotId !== previous.id);
			this.typed = this.typed.filter((step) => step.id !== previous.id);
		}
		this.mod.game.board[id].letter = this.tileLetter(tile);
		let bonus = slot.querySelector('.bonus');
		if (bonus) {
			bonus.style.display = 'none';
		}
		tile.classList.add('tempplacement');
		tile.classList.remove('highlighttile');
		slot.appendChild(tile);
		this.selected = null;
		this.stack.push(id);
		this.rememberHand();
		this.refreshMove();
		this.mod.syncBoardMap();
	}

	recallTile(tile) {
		if (!tile) {
			return;
		}
		let slot = tile.parentElement;
		if (slot && slot.classList.contains('slot') && this.mod.game?.board?.[slot.id]) {
			this.mod.game.board[slot.id].letter = '_';
			let bonus = slot.querySelector('.bonus');
			if (bonus) {
				bonus.style.display = '';
			}
			this.stack = this.stack.filter((id) => id !== slot.id);
			this.typed = this.typed.filter((step) => step.id !== slot.id);
		}
		tile.classList.remove('tempplacement', 'highlighttile', 'todelete');
		let rack = document.getElementById('tiles');
		if (rack) {
			let index = parseInt(tile.dataset.wbHome || '', 10);
			let others = Array.from(rack.querySelectorAll('.tile'));
			if (Number.isFinite(index) && others[index]) {
				rack.insertBefore(tile, others[index]);
			} else {
				rack.appendChild(tile);
			}
		}
		this.rememberHand();
		if (this.selected === tile) {
			this.selected = null;
		}
		this.mod.syncBoardMap();
	}

	recallAll() {
		this.typed = [];
		this.clearCursor();
		this.hideDirection();
		this.mod.clearBoard();
		this.stack = [];
		this.clearSelection();
		this.refreshMove();
	}

	undo() {
		while (this.stack.length) {
			let id = this.stack.pop();
			let slot = document.getElementById(id);
			let tile = slot && slot.querySelector('.tempplacement');
			if (tile) {
				this.recallTile(tile);
				break;
			}
		}
		this.refreshMove();
	}

	shuffle() {
		let host = document.getElementById('tiles');
		if (!host) {
			return;
		}
		let tiles = Array.from(host.children);
		for (let i = tiles.length - 1; i > 0; i--) {
			let j = Math.floor(Math.random() * (i + 1));
			let tmp = tiles[i];
			tiles[i] = tiles[j];
			tiles[j] = tmp;
		}
		tiles.forEach((tile) => host.appendChild(tile));
		this.rememberHand();
	}

	withQuiet(fn) {
		let notes = [];
		let previous = typeof salert === 'function' ? salert : null;
		let wrapped = (msg) => notes.push(String(msg));
		global.salert = wrapped;
		if (typeof window !== 'undefined') {
			window.salert = wrapped;
		}
		let first = this.mod.firstmove;
		let last = this.mod.last_played_word
			? JSON.parse(JSON.stringify(this.mod.last_played_word))
			: this.mod.last_played_word;
		let highlights = this.mod.tilesToHighlight ? this.mod.tilesToHighlight.slice() : this.mod.tilesToHighlight;
		try {
			let value = fn();
			return { value, notes };
		} finally {
			if (previous) {
				global.salert = previous;
				if (typeof window !== 'undefined') {
					window.salert = previous;
				}
			}
			this.mod.firstmove = first;
			this.mod.last_played_word = last;
			this.mod.tilesToHighlight = highlights;
		}
	}

	evaluate() {
		let placed = document.querySelectorAll('#gameboard .tempplacement');
		if (!placed.length) {
			return { state: 'empty', message: 'Place tiles on the board, then play the word.' };
		}
		let snapshot = [];
		placed.forEach((tile) => {
			let id = tile.parentElement.id;
			snapshot.push({ id, letter: this.mod.game.board[id].letter });
		});
		let parsed = this.mod.readWordFromBoard();
		let word = parsed[0];
		let orientation = parsed[1];
		let y = parsed[2];
		let x = parsed[3];
		if (!word || orientation === 'invalid') {
			return {
				state: 'invalid',
				message: 'Tiles must sit in one continuous row or column.'
			};
		}
		snapshot.forEach((item) => {
			this.mod.game.board[item.id].letter = '_';
		});
		let check = this.withQuiet(() => this.mod.isEntryValid(word, orientation, x, y));
		snapshot.forEach((item) => {
			this.mod.game.board[item.id].letter = item.letter;
		});
		if (!check.value) {
			return {
				state: 'invalid',
				word,
				message: check.notes[0] || 'That play is not legal.'
			};
		}
		let scored = this.withQuiet(() => this.mod.scorePlay(word, this.mod.game.player, orientation, x, y));
		snapshot.forEach((item) => {
			this.mod.game.board[item.id].letter = item.letter;
		});
		if (!(scored.value > 1)) {
			return {
				state: 'invalid',
				word,
				message: scored.notes[0] || 'That word is not in the dictionary.'
			};
		}
		return {
			state: 'valid',
			word,
			score: scored.value,
			orientation,
			x,
			y,
			message: ''
		};
	}

	releaseTurn() {
		this.exchanging = false;
		this.stack = [];
		this.typed = [];
		this.selected = null;
		this.clearCursor();
	}

	refreshMove(preset) {
		let view = preset || (this.myTurn() ? this.evaluate() : { state: 'wait' });
		let mine = this.myTurn();
		let pending = !!(this.cursor || document.querySelector('#gameboard .tempplacement'));
		let mode = mine && this.exchanging ? 'exchange' : mine && pending ? 'word' : 'idle';
		if (mode !== this.controlMode) {
			this.controlMode = mode;
			this.paintControls();
		}
		let line = document.getElementById('wb-turn');
		if (!line) {
			return view;
		}
		if (!this.myTurn()) {
			let name = this.mod.game.playerNames?.[this.mod.game.target - 1] || 'the other player';
			line.textContent = `Waiting for ${name}.`;
			return view;
		}
		if (this.exchanging) {
			line.textContent = 'Select tiles to exchange. Confirm ends your turn.';
			return view;
		}
		let rotate = document.getElementById('wb-rotate');
		if (rotate) {
			rotate.hidden = !this.canRotate();
		}
		let submit = document.getElementById('wb-submit');
		if (view.state === 'valid') {
			line.textContent = `${view.word}  ·  ${view.score}`;
			if (submit) {
				submit.disabled = false;
			}
		} else if (view.state === 'invalid') {
			line.textContent = view.message || 'That word cannot be played.';
			if (submit) {
				submit.disabled = true;
			}
		} else if (this.cursor && this.canRotate()) {
			line.textContent = this.cursor.dir === 'horizontal' ? 'Across. Rotate to play down.' : 'Down. Rotate to play across.';
		} else if (this.cursor) {
			line.textContent = this.cursor.dir === 'horizontal' ? 'Across. Type the word.' : 'Down. Type the word.';
		} else {
			line.textContent = 'Your turn — drag tiles onto the board or click a square and type.';
		}
		return view;
	}

	submit() {
		let view = this.evaluate();
		if (view.state !== 'valid') {
			this.refreshMove(view);
			return;
		}
		this.mod.clearBoard();
		this.stack = [];
		this.selected = null;
		let ok = this.mod.tryPlayingWord(view.x, view.y, view.orientation, view.word);
		if (!ok) {
			this.renderRack(true);
			this.refreshMove();
			return;
		}
		this.releaseTurn();
		this.renderControls();
	}

	beginExchange() {
		if (!this.myTurn()) {
			return;
		}
		this.recallAll();
		this.exchanging = true;
		this.renderControls();
		if (typeof $ !== 'undefined') {
			try {
				$('#tiles').sortable('disable');
			} catch (err) {}
		}
		this.refreshMove();
	}

	cancelExchange() {
		this.exchanging = false;
		document.querySelectorAll('#tiles .todelete').forEach((el) => el.classList.remove('todelete'));
		this.renderControls();
		if (typeof $ !== 'undefined') {
			try {
				$('#tiles').sortable('enable');
			} catch (err) {}
		}
		this.refreshMove();
	}

	confirmExchange() {
		let letters = '';
		document.querySelectorAll('#tiles .tile.todelete').forEach((tile) => {
			letters += this.tileLetter(tile);
		});
		let bag = this.mod.game?.deck?.[0]?.crypt?.length || 0;
		if (!letters || letters.length > bag) {
			this.say(letters ? 'You cannot exchange more tiles than are left.' : 'Select at least one tile to exchange.');
			return;
		}
		this.releaseTurn();
		this.mod.discardAndDrawTiles(letters);
	}

	async pass() {
		if (!this.myTurn()) {
			return;
		}
		let confirmed = true;
		if (typeof sconfirm === 'function') {
			confirmed = await sconfirm('Pass this turn without playing a word?');
		}
		if (!confirmed) {
			return;
		}
		this.releaseTurn();
		this.mod.clearBoard();
		this.mod.addMove('discard_tiles\t' + this.mod.game.player + '\t');
		this.mod.endTurn();
	}

	pointerDown(e, tile) {
		if (e.button > 0 || this.tileDrag || this.gesture) {
			return;
		}
		if (this.exchanging) {
			tile.classList.toggle('todelete');
			e.stopPropagation();
			return;
		}
		let rack = tile.parentElement && tile.parentElement.id === 'tiles';
		if (!this.myTurn() && !rack) {
			return;
		}
		let pending = tile.classList.contains('tempplacement');
		if (!rack && !pending) {
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		this.tileDrag = {
			tile,
			x: e.clientX,
			y: e.clientY,
			pointerId: e.pointerId,
			moved: false,
			ghost: null
		};
		this.onTileMove = (ev) => this.tileMove(ev);
		this.onTileUp = (ev) => this.tileUp(ev);
		window.addEventListener('pointermove', this.onTileMove);
		window.addEventListener('pointerup', this.onTileUp);
		window.addEventListener('pointercancel', this.onTileUp);
	}

	tileMove(e) {
		let drag = this.tileDrag;
		if (!drag || (e.pointerId != null && drag.pointerId != null && e.pointerId !== drag.pointerId)) {
			return;
		}
		if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) {
			return;
		}
		if (!drag.moved) {
			drag.moved = true;
			drag.tile.classList.remove('highlighttile');
			drag.tile.classList.add('wb-dragging');
			drag.ghost = drag.tile.cloneNode(true);
			drag.ghost.classList.add('wb-ghost');
			document.body.appendChild(drag.ghost);
		}
		drag.ghost.style.left = e.clientX + 'px';
		drag.ghost.style.top = e.clientY + 'px';
		this.showDrop(e.clientX, e.clientY, drag.tile);
	}

	tileUp(e) {
		let drag = this.tileDrag;
		if (!drag || (e.pointerId != null && drag.pointerId != null && e.pointerId !== drag.pointerId)) {
			return;
		}
		this.tileDrag = null;
		window.removeEventListener('pointermove', this.onTileMove);
		window.removeEventListener('pointerup', this.onTileUp);
		window.removeEventListener('pointercancel', this.onTileUp);
		if (drag.ghost) {
			drag.ghost.remove();
		}
		if (!drag.moved) {
			drag.tile.classList.remove('wb-dragging', 'highlighttile');
			this.clearDrop();
			this.onTileTap(drag.tile);
			this.previewSlot(e.clientX, e.clientY);
			return;
		}
		this.showDrop(e.clientX, e.clientY, drag.tile);
		drag.tile.classList.remove('wb-dragging', 'highlighttile');
		this.finishDrag(drag.tile);
		this.clearDrop();
		this.previewSlot(e.clientX, e.clientY);
	}

	onTileTap(tile) {
		if (tile.classList.contains('tempplacement')) {
			this.recallTile(tile);
			this.refreshMove();
		}
	}

	elementAt(x, y) {
		if (typeof document.elementFromPoint !== 'function') {
			return null;
		}
		let ghost = document.querySelector('.wb-ghost');
		if (ghost) {
			ghost.style.visibility = 'hidden';
		}
		let el = document.elementFromPoint(x, y);
		if (ghost) {
			ghost.style.visibility = '';
		}
		return el;
	}

	slotAt(x, y) {
		let slots = document.querySelectorAll('#gameboard .slot');
		for (let slot of slots) {
			let box = slot.getBoundingClientRect();
			if (box.width && box.height && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
				return slot;
			}
		}
		return null;
	}

	rackIndex(x, y, tile) {
		let rack = document.getElementById('tiles');
		let host = document.getElementById('wb-rack') || rack;
		if (!rack || !host) {
			return null;
		}
		let box = host.getBoundingClientRect();
		let pad = 40;
		if (!box.width && !box.height) {
			return null;
		}
		if (y < box.top - pad || y > box.bottom + pad) {
			return null;
		}
		let tiles = Array.from(rack.children).filter(
			(item) => item !== tile && item.classList && item.classList.contains('tile')
		);
		for (let i = 0; i < tiles.length; i++) {
			let rect = tiles[i].getBoundingClientRect();
			let mid = rect.left + (rect.width || tiles[i].offsetWidth) / 2;
			if (x < mid) {
				return i;
			}
		}
		return tiles.length;
	}

	showDrop(x, y, tile) {
		this.clearDrop();
		this.drop = null;
		let el = this.elementAt(x, y);
		if (el && el.closest && el.closest('.game-minimap, .wb-playerbox, .game-menu, .game-zoom, #saito-header')) {
			return;
		}
		let rackHit = el && el.closest && el.closest('#wb-dock, #wb-rack, #tiles');
		if (rackHit) {
			let index = this.rackIndex(x, y, tile);
			if (index == null) {
				return;
			}
			this.drop = { kind: 'rack', index };
			this.placeCaret(index, tile);
			return;
		}
		let slot = this.slotAt(x, y);
		if (slot) {
			slot.classList.add('wb-target');
			if (this.myTurn()) {
				let occupied = slot.querySelector('.tile');
				if (!occupied || occupied === tile) {
					this.drop = { kind: 'slot', slot };
				}
			}
			return;
		}
		let index = this.rackIndex(x, y, tile);
		if (index == null) {
			return;
		}
		this.drop = { kind: 'rack', index };
		this.placeCaret(index, tile);
	}

	previewSlot(x, y) {
		if (this.tileDrag) {
			return;
		}
		let el = this.elementAt(x, y);
		let blocked = el && el.closest && el.closest('#wb-dock, #wb-rack, .wb-playerbox, .game-minimap, .game-menu, .game-zoom, #saito-header, .wb-dir');
		let slot = blocked ? null : this.slotAt(x, y);
		document.querySelectorAll('#gameboard .slot.wb-hover').forEach((cell) => {
			if (cell !== slot) {
				cell.classList.remove('wb-hover');
			}
		});
		if (slot) {
			slot.classList.add('wb-hover');
		}
	}

	placeCaret(index, tile) {
		let rack = document.getElementById('tiles');
		if (!rack) {
			return;
		}
		let tiles = Array.from(rack.children).filter(
			(item) => item !== tile && item.classList && item.classList.contains('tile')
		);
		let caret = document.createElement('i');
		caret.id = 'wb-caret';
		caret.className = 'wb-caret';
		if (tiles[index]) {
			rack.insertBefore(caret, tiles[index]);
		} else {
			rack.appendChild(caret);
		}
	}

	clearDrop() {
		document.querySelectorAll('.wb-target, .wb-bad, .wb-open, .wb-hover').forEach((el) => {
			el.classList.remove('wb-target', 'wb-bad', 'wb-open', 'wb-hover');
		});
		let caret = document.getElementById('wb-caret');
		if (caret) {
			caret.remove();
		}
	}

	finishDrag(tile) {
		let drop = this.drop;
		this.drop = null;
		if (drop && drop.kind === 'slot' && this.myTurn()) {
			let occupied = drop.slot.querySelector('.tile');
			if (!occupied || occupied === tile) {
				let typing = !!this.cursor;
				this.placeOn(drop.slot, tile);
				if (!typing && drop.slot.querySelector('.tile') === tile) {
					this.followPlacement(drop.slot);
				}
			}
			return;
		}
		if (drop && drop.kind === 'rack') {
			this.placeInRack(tile, drop.index);
			this.rememberHand();
			this.refreshMove();
			return;
		}
		if (tile.classList.contains('tempplacement')) {
			this.recallTile(tile);
			this.refreshMove();
		}
	}

	placeInRack(tile, index) {
		if (tile.classList.contains('tempplacement')) {
			this.recallTile(tile);
		}
		let rack = document.getElementById('tiles');
		if (!rack) {
			return;
		}
		tile.classList.remove('highlighttile', 'wb-dragging');
		let others = Array.from(rack.querySelectorAll('.tile')).filter((item) => item !== tile);
		if (others[index]) {
			rack.insertBefore(tile, others[index]);
		} else {
			rack.appendChild(tile);
		}
	}

	bindKeyboard() {
		if (this.keyBound || typeof document === 'undefined') {
			return;
		}
		this.keyBound = true;
		document.addEventListener('keydown', (e) => this.onKey(e));
	}

	onKey(e) {
		if (!this.myTurn() || this.exchanging) {
			return;
		}
		if (e.metaKey || e.ctrlKey || e.altKey) {
			return;
		}
		let field = e.target && e.target.closest && e.target.closest('input, textarea, select');
		if (field) {
			return;
		}
		if (e.key === 'Escape') {
			e.preventDefault();
			this.hideDirection();
			this.cancelTyping();
			return;
		}
		if (!this.cursor) {
			return;
		}
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			this.setPlacementAxis('horizontal');
			return;
		}
		if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			this.setPlacementAxis('vertical');
			return;
		}
		if (e.key === 'Backspace') {
			e.preventDefault();
			this.backspaceTyping();
			return;
		}
		if (e.key === 'Enter') {
			e.preventDefault();
			let view = this.evaluate();
			if (view.state === 'valid') {
				this.submit();
			} else {
				this.refreshMove(view);
			}
			return;
		}
		let ch = String(e.key || '').toUpperCase();
		if (!/^[A-Z]$/.test(ch)) {
			return;
		}
		e.preventDefault();
		this.typeLetter(ch);
	}

	beginTyping(slot, gestureDir) {
		if (!slot || !slot.id) {
			return;
		}
		let [row, col] = slot.id.split('_').map((n) => parseInt(n, 10));
		let dirs = this.openDirections(row, col);
		if (!dirs.length) {
			return;
		}
		let dir = dirs.length === 1 ? dirs[0] : null;
		if (!dir && gestureDir && dirs.includes(gestureDir)) {
			dir = gestureDir;
		}
		if (!dir) {
			dir = dirs.includes('horizontal') ? 'horizontal' : dirs[0];
		}
		this.armTyping(row, col, dir);
	}

	openDirections(row, col) {
		let committed = (r, c) => {
			let slot = document.getElementById(r + '_' + c);
			if (!slot) {
				return false;
			}
			let tile = slot.querySelector('.tile');
			return !!(tile && !tile.classList.contains('tempplacement'));
		};
		let across = committed(row, col - 1) || committed(row, col + 1);
		let down = committed(row - 1, col) || committed(row + 1, col);
		if (across && !down) {
			return ['horizontal'];
		}
		if (down && !across) {
			return ['vertical'];
		}
		let horizontal = col < 15;
		let vertical = row < 15;
		let dirs = [];
		if (horizontal) {
			dirs.push('horizontal');
		}
		if (vertical) {
			dirs.push('vertical');
		}
		return dirs;
	}

	showDirection(slot, dirs) {
		this.hideDirection();
		let pop = document.createElement('div');
		pop.id = 'wb-dir';
		pop.className = 'wb-dir';
		pop.dataset.origin = slot.id;
		pop.setAttribute('role', 'menu');
		dirs.forEach((dir) => {
			let button = document.createElement('button');
			button.type = 'button';
			button.textContent = dir === 'horizontal' ? 'Across' : 'Down';
			button.onclick = (e) => {
				e.stopPropagation();
				let [row, col] = slot.id.split('_').map((n) => parseInt(n, 10));
				this.armTyping(row, col, dir);
			};
			pop.appendChild(button);
		});
		document.body.appendChild(pop);
		let box = slot.getBoundingClientRect();
		pop.style.left = Math.max(8, box.left) + 'px';
		pop.style.top = Math.max(8, box.bottom + 6) + 'px';
	}

	hideDirection() {
		let pop = document.getElementById('wb-dir');
		if (pop) {
			pop.remove();
		}
	}

	armTyping(row, col, dir) {
		this.hideDirection();
		this.cursor = { row, col, dir, origin: row + '_' + col };
		this.markCursor();
		this.highlightAxis();
		this.refreshMove();
	}

	clearAxis() {
		document.querySelectorAll('.wb-axis').forEach((el) => el.classList.remove('wb-axis'));
	}

	previewAxis(slot, dir) {
		this.clearAxis();
		if (!slot) {
			return;
		}
		let [row, col] = slot.id.split('_').map((n) => parseInt(n, 10));
		for (let i = 1; i <= 15; i++) {
			let id = dir === 'horizontal' ? row + '_' + i : i + '_' + col;
			let cell = document.getElementById(id);
			if (cell) {
				cell.classList.add('wb-axis');
			}
		}
	}

	highlightAxis() {
		if (!this.cursor) {
			this.clearAxis();
			return;
		}
		let origin = document.getElementById(this.cursor.origin);
		this.previewAxis(origin, this.cursor.dir);
	}

	orderedPending() {
		let tiles = Array.from(document.querySelectorAll('#gameboard .tempplacement'));
		let dir = this.cursor ? this.cursor.dir : 'horizontal';
		return tiles.sort((a, b) => {
			let [ar, ac] = a.parentElement.id.split('_').map((n) => parseInt(n, 10));
			let [br, bc] = b.parentElement.id.split('_').map((n) => parseInt(n, 10));
			return dir === 'horizontal' ? ac - bc || ar - br : ar - br || ac - bc;
		});
	}

	orientationFits(row, col, dir, tiles) {
		let vacating = new Set(tiles.map((tile) => tile.parentElement.id));
		for (let i = 0; i < tiles.length; i++) {
			let id = dir === 'horizontal' ? row + '_' + (col + i) : row + i + '_' + col;
			let slot = document.getElementById(id);
			if (!slot) {
				return false;
			}
			let occupied = slot.querySelector('.tile');
			if (occupied && !vacating.has(id)) {
				return false;
			}
		}
		return true;
	}

	canRotate() {
		if (!this.cursor) {
			return false;
		}
		let [row, col] = this.cursor.origin.split('_').map((n) => parseInt(n, 10));
		if (this.openDirections(row, col).length < 2) {
			return false;
		}
		let tiles = this.orderedPending();
		if (!tiles.length) {
			return true;
		}
		let next = this.cursor.dir === 'horizontal' ? 'vertical' : 'horizontal';
		return this.orientationFits(row, col, next, tiles);
	}

	rotate() {
		if (!this.cursor) {
			return;
		}
		let next = this.cursor.dir === 'horizontal' ? 'vertical' : 'horizontal';
		let [row, col] = this.cursor.origin.split('_').map((n) => parseInt(n, 10));
		let tiles = this.orderedPending();
		if (!this.canRotate() || (tiles.length && !this.orientationFits(row, col, next, tiles))) {
			this.tone();
			this.say('That word does not fit the other way.');
			return;
		}
		this.setPlacementAxis(next);
	}

	setPlacementAxis(dir) {
		if (!this.cursor || (dir !== 'horizontal' && dir !== 'vertical')) {
			return;
		}
		if (this.cursor.dir === dir) {
			this.markCursor();
			return;
		}
		let [row, col] = this.cursor.origin.split('_').map((n) => parseInt(n, 10));
		let tiles = this.orderedPending();
		if (tiles.length && this.orientationFits(row, col, dir, tiles)) {
			let letters = tiles.map((tile) => this.tileLetter(tile));
			tiles.forEach((tile) => {
				let slot = tile.parentElement;
				if (this.mod.game.board[slot.id]) {
					this.mod.game.board[slot.id].letter = '_';
				}
				let bonus = slot.querySelector('.bonus');
				if (bonus) {
					bonus.style.display = '';
				}
			});
			tiles.forEach((tile, i) => {
				let id = dir === 'horizontal' ? row + '_' + (col + i) : row + i + '_' + col;
				let slot = document.getElementById(id);
				this.mod.game.board[id].letter = letters[i];
				let bonus = slot.querySelector('.bonus');
				if (bonus) {
					bonus.style.display = 'none';
				}
				tile.classList.add('tempplacement');
				slot.appendChild(tile);
			});
			this.stack = tiles.map((_, i) => (dir === 'horizontal' ? row + '_' + (col + i) : row + i + '_' + col));
			this.typed = this.stack.map((id) => ({ kind: 'place', id }));
			this.cursor.dir = dir;
			this.cursor.row = dir === 'vertical' ? row + tiles.length : row;
			this.cursor.col = dir === 'horizontal' ? col + tiles.length : col;
		} else {
			this.cursor.dir = dir;
		}
		this.markCursor();
		this.highlightAxis();
		this.refreshMove();
	}

	markCursor() {
		document.querySelectorAll('.wb-origin, .wb-cursor').forEach((el) => {
			el.classList.remove('wb-origin', 'wb-cursor');
		});
		let arrow = document.getElementById('wb-place-arrow');
		if (!this.cursor) {
			if (arrow) {
				arrow.remove();
			}
			return;
		}
		let origin = document.getElementById(this.cursor.origin);
		let current = document.getElementById(this.cursor.row + '_' + this.cursor.col);
		if (origin) {
			origin.classList.add('wb-origin');
		}
		if (!current) {
			if (arrow) {
				arrow.remove();
			}
			return;
		}
		current.classList.add('wb-cursor');
		if (!arrow) {
			arrow = document.createElement('div');
			arrow.id = 'wb-place-arrow';
			arrow.className = 'wb-place-arrow';
			arrow.setAttribute('aria-hidden', 'true');
		}
		arrow.textContent = '';
		arrow.classList.toggle('wb-down', this.cursor.dir === 'vertical');
		current.appendChild(arrow);
	}

	clearCursor() {
		this.cursor = null;
		this.markCursor();
		this.clearAxis();
	}

	takeRackTile(letter) {
		let tiles = document.querySelectorAll('#tiles .tile');
		for (let tile of tiles) {
			if (this.tileLetter(tile) === letter) {
				return tile;
			}
		}
		return null;
	}

	typeLetter(letter) {
		if (!this.cursor) {
			return;
		}
		let fromRow = this.cursor.row;
		let fromCol = this.cursor.col;
		for (let guard = 0; guard < 16; guard++) {
			let id = this.cursor.row + '_' + this.cursor.col;
			let slot = document.getElementById(id);
			if (!slot) {
				this.cursor.row = fromRow;
				this.cursor.col = fromCol;
				this.markCursor();
				this.say('That letter runs off the board.');
				return;
			}
			let existing = slot.querySelector('.tile');
			if (existing) {
				if (this.tileLetter(existing) === letter) {
					this.typed.push({ kind: 'skip', id, fromRow, fromCol });
					this.advanceCursor();
					this.refreshMove();
					return;
				}
				if (!existing.classList.contains('tempplacement')) {
					if (this.cursor.dir === 'horizontal') {
						this.cursor.col += 1;
					} else {
						this.cursor.row += 1;
					}
					continue;
				}
				this.cursor.row = fromRow;
				this.cursor.col = fromCol;
				this.markCursor();
				this.say('That square already has a new tile.');
				return;
			}
			let tile = this.takeRackTile(letter);
			if (!tile) {
				this.cursor.row = fromRow;
				this.cursor.col = fromCol;
				this.markCursor();
				this.tone();
				this.shake();
				this.say('No ' + letter + ' in your tray.');
				return;
			}
			this.placeOn(slot, tile);
			this.typed.push({ kind: 'place', id, fromRow, fromCol });
			this.advanceCursor();
			return;
		}
		this.cursor.row = fromRow;
		this.cursor.col = fromCol;
		this.markCursor();
	}

	advanceCursor() {
		if (!this.cursor) {
			return;
		}
		if (this.cursor.dir === 'horizontal') {
			this.cursor.col += 1;
		} else {
			this.cursor.row += 1;
		}
		this.markCursor();
	}

	backspaceTyping() {
		let last = this.typed.pop();
		if (!last) {
			this.clearCursor();
			this.refreshMove();
			return;
		}
		if (last.kind === 'place') {
			let slot = document.getElementById(last.id);
			let tile = slot && slot.querySelector('.tempplacement');
			if (tile) {
				this.recallTile(tile);
			}
		}
		if (Number.isFinite(last.fromRow) && Number.isFinite(last.fromCol)) {
			this.cursor.row = last.fromRow;
			this.cursor.col = last.fromCol;
		} else {
			let [row, col] = last.id.split('_').map((n) => parseInt(n, 10));
			this.cursor.row = row;
			this.cursor.col = col;
		}
		this.markCursor();
		this.refreshMove();
	}

	followPlacement(slot) {
		if (!slot || !slot.id || this.cursor) {
			return;
		}
		let [row, col] = slot.id.split('_').map((n) => parseInt(n, 10));
		let dir = col < 15 ? 'horizontal' : 'vertical';
		let nrow = dir === 'vertical' ? row + 1 : row;
		let ncol = dir === 'horizontal' ? col + 1 : col;
		if (!document.getElementById(nrow + '_' + ncol)) {
			return;
		}
		this.cursor = { row: nrow, col: ncol, dir, origin: slot.id };
		this.markCursor();
		this.highlightAxis();
		this.refreshMove();
	}

	cancelTyping() {
		while (this.typed.length) {
			this.backspaceTyping();
		}
		this.clearCursor();
		this.hideDirection();
		this.refreshMove();
	}

	choosePopup(dir) {
		let pop = document.getElementById('wb-dir');
		if (!pop || !pop.dataset.origin) {
			return;
		}
		let [row, col] = pop.dataset.origin.split('_').map((n) => parseInt(n, 10));
		this.armTyping(row, col, dir);
	}

	tone() {
		try {
			let Ctx = window.AudioContext || window.webkitAudioContext;
			if (!Ctx) {
				return;
			}
			if (!this.audio) {
				this.audio = new Ctx();
			}
			let now = this.audio.currentTime;
			let osc = this.audio.createOscillator();
			let gain = this.audio.createGain();
			osc.type = 'sine';
			osc.frequency.value = 196;
			gain.gain.setValueAtTime(0.0001, now);
			gain.gain.exponentialRampToValueAtTime(0.035, now + 0.015);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
			osc.connect(gain);
			gain.connect(this.audio.destination);
			osc.start(now);
			osc.stop(now + 0.15);
		} catch (err) {}
	}

	shake() {
		let nodes = [document.getElementById('wb-rack')];
		if (this.cursor) {
			nodes.push(document.getElementById(this.cursor.row + '_' + this.cursor.col));
		}
		nodes.forEach((node) => {
			if (!node) {
				return;
			}
			node.classList.remove('wb-shake');
			void node.offsetWidth;
			node.classList.add('wb-shake');
		});
	}

	bindHud() {
		let dock = document.getElementById('wb-dock');
		if (!dock || dock.dataset.wbDrag) {
			return;
		}
		dock.dataset.wbDrag = '1';
		dock.addEventListener(
			'pointerdown',
			(e) => {
				if (e.button > 0 || this.tileDrag || this.gesture) {
					return;
				}
				if (e.target.closest && e.target.closest('.tile, button, a, input, select, textarea')) {
					return;
				}
				let box = dock.getBoundingClientRect();
				let origin = {
					x: e.clientX,
					y: e.clientY,
					left: box.left,
					top: box.top,
					w: box.width,
					h: box.height,
					pointerId: e.pointerId
				};
				let move = (ev) => {
					if (ev.pointerId != null && origin.pointerId != null && ev.pointerId !== origin.pointerId) {
						return;
					}
					if (Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < 4) {
						return;
					}
					let left = origin.left + ev.clientX - origin.x;
					let top = origin.top + ev.clientY - origin.y;
					left = Math.max(8, Math.min(left, window.innerWidth - origin.w - 8));
					top = Math.max(8, Math.min(top, window.innerHeight - origin.h - 8));
					dock.style.left = left + 'px';
					dock.style.top = top + 'px';
					dock.style.bottom = 'auto';
					dock.style.transform = 'none';
					this.hudDragged = true;
				};
				let up = (ev) => {
					if (ev.pointerId != null && origin.pointerId != null && ev.pointerId !== origin.pointerId) {
						return;
					}
					window.removeEventListener('pointermove', move);
					window.removeEventListener('pointerup', up);
					window.removeEventListener('pointercancel', up);
					dock.classList.remove('wb-moving');
				};
				e.preventDefault();
				window.addEventListener('pointermove', move);
				window.addEventListener('pointerup', up);
				window.addEventListener('pointercancel', up);
			},
			true
		);
	}

	placeHud() {
		if (this.hudDragged) {
			return;
		}
		let dock = document.getElementById('wb-dock');
		let board = document.getElementById('gameboard');
		if (!dock || !board) {
			return;
		}
		let box = board.getBoundingClientRect();
		let width = dock.offsetWidth || dock.getBoundingClientRect().width;
		let height = dock.offsetHeight || dock.getBoundingClientRect().height;
		if (!width || !height || !box.width) {
			return;
		}
		let left = box.left + box.width / 2 - width / 2;
		let top = box.bottom + 12;
		left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
		top = Math.max(8, Math.min(top, window.innerHeight - height - 8));
		dock.style.left = left + 'px';
		dock.style.top = top + 'px';
		dock.style.bottom = 'auto';
		dock.style.transform = 'none';
	}

	releaseBoardDrag() {
		let board = document.getElementById('gameboard');
		if (!board || board.classList.contains('game-minimap-clone')) {
			return;
		}
		if (typeof $ !== 'undefined' && $.fn && $.fn.draggable) {
			let $board = $(board);
			try {
				if ($board.data('ui-draggable')) {
					$board.draggable('destroy');
				}
			} catch (err) {}
		}
		board.classList.remove('ui-draggable', 'ui-draggable-handle', 'ui-draggable-disabled', 'ui-state-disabled');
		board.style.pointerEvents = 'auto';
	}

	armBoardDrag() {
		this.releaseBoardDrag();
	}

	say(message) {
		let note = document.getElementById('wb-turn');
		if (note) {
			note.textContent = message;
		}
	}

	attachTouch() {
		let board = document.getElementById('gameboard');
		if (!board || board.dataset.wbTouch) {
			return;
		}
		board.dataset.wbTouch = '1';
		let self = this;
		board.addEventListener(
			'touchstart',
			(e) => {
				if (e.touches.length !== 2) {
					return;
				}
				let b = self.mod.getBoardState();
				self.touchOrigin = {
					pinch: self.distance(e.touches),
					scale: b ? b.scale : 1
				};
			},
			{ passive: true }
		);
		board.addEventListener(
			'touchmove',
			(e) => {
				if (!self.touchOrigin || e.touches.length !== 2 || !self.touchOrigin.pinch) {
					return;
				}
				e.preventDefault();
				let next = Math.round(
					self.touchOrigin.scale * 100 * (self.distance(e.touches) / self.touchOrigin.pinch)
				);
				self.mod.setBoardScale(next, false);
			},
			{ passive: false }
		);
		board.addEventListener('touchend', () => {
			self.touchOrigin = null;
		});
	}

	distance(touches) {
		let dx = touches[0].clientX - touches[1].clientX;
		let dy = touches[0].clientY - touches[1].clientY;
		return Math.max(1, Math.hypot(dx, dy));
	}

	attachMinimapTouch() {
		let map = document.querySelector('.game-minimap .board');
		if (!map || map.dataset.wbTouch) {
			return;
		}
		map.dataset.wbTouch = '1';
		let self = this;
		let point = null;
		map.addEventListener(
			'touchstart',
			(e) => {
				if (e.touches.length !== 1) {
					return;
				}
				point = { x: e.touches[0].clientX, y: e.touches[0].clientY };
			},
			{ passive: true }
		);
		map.addEventListener(
			'touchmove',
			(e) => {
				if (!point || e.touches.length !== 1) {
					return;
				}
				e.preventDefault();
				point = { x: e.touches[0].clientX, y: e.touches[0].clientY };
				self.centerMinimap(point.x, point.y);
			},
			{ passive: false }
		);
		map.addEventListener('touchend', () => {
			if (point) {
				self.centerMinimap(point.x, point.y);
			}
			point = null;
		});
	}

	centerMinimap(clientX, clientY) {
		let minimap = this.mod.minimap;
		let b = this.mod.getBoardState();
		let board = document.querySelector('.game-minimap .board');
		if (!minimap || !b || !board) {
			return;
		}
		let box = board.getBoundingClientRect();
		if (!box.width || !box.height) {
			return;
		}
		let frame = minimap.viewFrame(b);
		let boardX = frame.x + ((clientX - box.left) / box.width) * frame.width;
		let boardY = frame.y + ((clientY - box.top) / box.height) * frame.height;
		let viewW = window.innerWidth / b.scale;
		let viewH = window.innerHeight / b.scale;
		let visX = boardX - viewW / 2;
		let visY = boardY - viewH / 2;
		visX = Math.max(0, Math.min(visX, Math.max(0, b.width - viewW)));
		visY = Math.max(0, Math.min(visY, Math.max(0, b.height - viewH)));
		this.mod.setBoardPosition(-visX * b.scale, -visY * b.scale);
		minimap.render();
	}
}

module.exports = WordblocksPlay;
