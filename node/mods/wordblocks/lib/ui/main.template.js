const BoardTemplate = require('./board.template');

module.exports = () => {
	return `
    <div class="wb-shell" id="wb-shell">
      <aside class="wb-rail" id="wb-rail" aria-label="Players"></aside>
      <div class="wb-stage" id="wb-stage">
        ${BoardTemplate()}
      </div>
      <footer class="wb-dock" id="wb-dock">
        <div id="wb-hud-dock"></div>
        <p class="wb-turn" id="wb-turn"></p>
        <div class="wb-rack" id="wb-rack" aria-label="Tile rack">
          <div class="tiles" id="tiles"></div>
        </div>
        <div class="wb-controls" id="wb-controls"></div>
      </footer>
    </div>
  `;
};
