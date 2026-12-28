const PhysicsConfig = require('./physics-config');

class World {
  constructor(config = PhysicsConfig) {
    this.config = config;
    this.width = config.world.width;
    this.height = config.world.height;
    this.ground_y = config.world.ground_y;
  }

  clampPlayer(player) {
    const box = player.collisionBox();
    let hit_wall = false;

    if (box.x < 0) {
      player.x = 0;
      hit_wall = true;
    }

    if (box.x + box.width > this.width) {
      player.x = this.width - box.width;
      hit_wall = true;
    }

    if (hit_wall) {
      player.x_speed = 0;
      player.x_force = 0;
    }

    const feet = player.y + box.height;
    if (feet >= this.ground_y && player.y_speed >= 0) {
      player.y = this.ground_y - box.height;
      player.y_speed = 0;
      player.y_force = 0;
      player.y_sub = 0;
      player.grounded = true;
    } else if (feet < this.ground_y) {
      player.grounded = false;
    }

    if (player.y < 0) {
      player.y = 0;
      if (player.y_speed < 0) {
        player.y_speed = 0;
        player.y_force = 0;
      }
    }
  }
}

module.exports = World;
