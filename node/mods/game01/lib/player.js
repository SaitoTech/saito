const PhysicsConfig = require('./physics-config');

class Player {
  constructor(config = PhysicsConfig) {
    this.config = config;
    this.reset();
  }

  reset() {
    const player = this.config.player;
    const ground_y = this.config.world.ground_y;

    this.x = player.start_x;
    this.y = ground_y - player.collision_height;
    this.x_force = 0;
    this.y_sub = 0;
    this.x_speed = 0;
    this.y_speed = 0;
    this.y_force = 0;
    this.ax = 0;
    this.ay = 0;
    this.facing = 1;
    this.moving_dir = 1;
    this.grounded = true;
    this.running_timer = 0;
    this.running_speed = false;
    this.jump_row = 0;
    this.jump_origin_y = this.y;
    this.hold_gravity = this.config.jump.hold_gravity[0];
    this.fall_gravity = this.config.jump.fall_gravity[0];
    this.movement_state = 'idle';
    this.jump_state = 'grounded';
    this.jump_held_previous = false;
  }

  collisionBox() {
    return {
      x: this.x,
      y: this.y,
      width: this.config.player.collision_width,
      height: this.config.player.collision_height
    };
  }

  spriteBox() {
    return {
      x: this.x + this.config.player.sprite_offset_x,
      y: this.y + this.config.player.sprite_offset_y,
      width: this.config.player.sprite_width,
      height: this.config.player.sprite_height
    };
  }

  horizontalSpeedPixels() {
    const packed = (this.x_speed << 8) + this.x_force;
    return packed / 256 / 16;
  }

  verticalSpeedPixels() {
    const sign = this.y_speed < 0 ? -1 : 1;
    return this.y_speed + sign * (this.y_force / 256);
  }
}

module.exports = Player;
