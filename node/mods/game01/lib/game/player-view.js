/**
 * Presentation of the player. Physics owns the collision box; this view
 * owns how that body is drawn. Swap the rectangle for an animated sprite
 * here later without changing the physics controller.
 */
class PlayerView {
  constructor(scene, player) {
    this.scene = scene;
    this.player = player;
    this.display = null;
  }

  create() {
    const sprite = this.player.spriteBox();
    this.display = this.scene.add.rectangle(
      sprite.x + sprite.width / 2,
      sprite.y + sprite.height / 2,
      sprite.width,
      sprite.height,
      0xff6b4a
    );
    this.display.setStrokeStyle(1, 0x7a2418);
    this.display.setDepth(10);
  }

  sync() {
    if (!this.display) {
      return;
    }

    const sprite = this.player.spriteBox();
    this.display.setPosition(sprite.x + sprite.width / 2, sprite.y + sprite.height / 2);
    this.display.setFillStyle(this.player.facing < 0 ? 0xff8a3d : 0xff6b4a);
  }

  destroy() {
    if (this.display) {
      this.display.destroy();
      this.display = null;
    }
  }
}

module.exports = PlayerView;
