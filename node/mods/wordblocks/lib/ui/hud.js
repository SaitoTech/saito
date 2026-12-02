const GameHUD2 = require('../../../../lib/saito/ui/game-hud2/game-hud2');

class WordblocksHUD extends GameHUD2 {
	constructor(app, mod) {
		super(app, mod);
		this.container = '#wb-hud-dock';
	}

	render() {
		super.render();
		let hud = document.getElementById('game-hud2');
		if (hud) {
			hud.classList.add('wb-hud');
		}
	}
}

module.exports = WordblocksHUD;
