const PlayerView = require('./player-view');

/**
 * Phaser scene: rendering, camera, and keyboard sampling only.
 * Movement is simulated by the physics controller owned by the viewport.
 */
class PlayScene {
  constructor(viewport) {
    this.viewport = viewport;
  }

  createSceneClass() {
    const viewport = this.viewport;

    return class Game01Scene extends Phaser.Scene {
      constructor() {
        super({ key: 'game01-play' });
      }

      create() {
        const world = viewport.world;
        this.cameras.main.setBackgroundColor('#5aa7e8');

        this.add.rectangle(world.width / 2, world.ground_y / 2, world.width, world.ground_y, 0x5aa7e8);
        this.add.rectangle(
          world.width / 2,
          world.ground_y + (world.height - world.ground_y) / 2,
          world.width,
          world.height - world.ground_y,
          0x3f9a4a
        );
        this.add.rectangle(world.width / 2, world.ground_y + 1, world.width, 2, 0x2d6b34);

        viewport.player_view = new PlayerView(this, viewport.player);
        viewport.player_view.create();

        this.cursors = this.input.keyboard.addKeys({
          left: Phaser.Input.Keyboard.KeyCodes.LEFT,
          right: Phaser.Input.Keyboard.KeyCodes.RIGHT,
          a: Phaser.Input.Keyboard.KeyCodes.A,
          d: Phaser.Input.Keyboard.KeyCodes.D,
          up: Phaser.Input.Keyboard.KeyCodes.UP,
          space: Phaser.Input.Keyboard.KeyCodes.SPACE,
          z: Phaser.Input.Keyboard.KeyCodes.Z,
          shift: Phaser.Input.Keyboard.KeyCodes.SHIFT
        });

        this.input.keyboard.addCapture('LEFT,RIGHT,UP,SPACE,Z,A,D,SHIFT');
        viewport.onSceneReady(this);
      }

      update() {
        viewport.sampleKeyboard(this.cursors);
        viewport.player_view?.sync();
      }
    };
  }
}

module.exports = PlayScene;
