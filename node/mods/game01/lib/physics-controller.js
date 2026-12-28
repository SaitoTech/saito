const PhysicsConfig = require('./physics-config');

/**
 * Independent platform-physics controller.
 *
 * This object owns movement, jumping, gravity, and collision response.
 * It does not know about Phaser, canvas drawing, or DOM input.
 *
 * Horizontal speed is stored as a signed 16-bit value: the high byte is
 * speed in 1/16 px/frame, the low byte is subspeed used only for
 * acceleration. Vertical motion uses a similar split, but vertical
 * subspeed does contribute to position.
 */
class PhysicsController {
  constructor(config = PhysicsConfig) {
    this.config = config;
  }

  step(player, input, world) {
    input.beginFrame();

    this.updateRunningState(player, input);
    this.applyHorizontal(player, input);
    this.tryJump(player, input);
    this.applyVertical(player, input);
    this.integrate(player);
    world.clampPlayer(player);
    this.updateStates(player, input);

    player.jump_held_previous = input.jump;
    input.endFrame();
  }

  packHorizontal(player) {
    return (player.x_speed << 8) + player.x_force;
  }

  unpackHorizontal(player, packed) {
    player.x_speed = packed >> 8;
    player.x_force = packed & 0xff;
  }

  updateRunningState(player, input) {
    const direction = input.horizontalDirection();
    const moving_with_input =
      player.grounded && direction !== 0 && direction === player.moving_dir;

    if (input.run && moving_with_input) {
      player.running_timer = this.config.horizontal.running_timer_frames;
    } else if (player.running_timer > 0) {
      player.running_timer -= 1;
    }

    const abs_speed = Math.abs(player.x_speed);
    if (abs_speed >= this.config.horizontal.run_speed_threshold) {
      player.running_speed = true;
    }
    if (direction === player.moving_dir && abs_speed < this.config.horizontal.run_speed_threshold) {
      player.running_speed = false;
    }
  }

  applyHorizontal(player, input) {
    const direction = input.horizontalDirection();
    const abs_speed = Math.abs(player.x_speed);

    if (player.x_speed > 0) {
      player.moving_dir = 1;
    } else if (player.x_speed < 0) {
      player.moving_dir = -1;
    }

    if (direction !== 0) {
      player.facing = direction;
    }

    let index = 0;
    if (!player.grounded) {
      if (abs_speed < this.config.horizontal.air_fast_threshold) {
        index += 1;
        if (player.running_speed) {
          index += 1;
        }
      }
    } else if (direction !== player.moving_dir) {
      index += 1;
      if (player.running_speed) {
        index += 1;
      }
    } else if (!input.run && player.running_timer === 0) {
      index += 1;
    }

    let force = this.config.horizontal.friction_data[index];
    if (player.facing !== player.moving_dir) {
      force *= 2;
    }

    const previous_packed = this.packHorizontal(player);

    if (direction !== 0) {
      this.unpackHorizontal(player, previous_packed + direction * force);
    } else if (previous_packed !== 0) {
      const toward_zero = previous_packed > 0 ? -1 : 1;
      let next_packed = previous_packed + toward_zero * force;
      if ((previous_packed > 0 && next_packed < 0) || (previous_packed < 0 && next_packed > 0)) {
        next_packed = 0;
      }
      this.unpackHorizontal(player, next_packed);
    }

    this.capHorizontalSpeed(player, input, direction);

    player.ax = ((this.packHorizontal(player) - previous_packed) / 256) / 16;
  }

  capHorizontalSpeed(player, input, direction) {
    const running = input.run || player.running_timer > 0;
    const walk_max = this.config.horizontal.walk_max_speed;
    const run_max = this.config.horizontal.run_max_speed;
    const packed = this.packHorizontal(player);

    if (player.x_speed > run_max) {
      this.unpackHorizontal(player, (run_max << 8) + player.x_force);
    } else if (player.x_speed < -run_max) {
      this.unpackHorizontal(player, ((-run_max) << 8) + player.x_force);
    }

    const accelerating_into_cap =
      direction !== 0 && Math.sign(direction) === Math.sign(packed || direction);

    if (!running && accelerating_into_cap) {
      if (player.x_speed > walk_max) {
        this.unpackHorizontal(player, (walk_max << 8) + player.x_force);
      } else if (player.x_speed < -walk_max) {
        this.unpackHorizontal(player, ((-walk_max) << 8) + player.x_force);
      }
    }
  }

  tryJump(player, input) {
    if (!input.jump_pressed || !player.grounded) {
      return;
    }

    const abs_speed = Math.abs(player.x_speed);
    let row = 0;
    const thresholds = this.config.jump.speed_thresholds;
    for (let i = 0; i < thresholds.length; i++) {
      if (abs_speed < thresholds[i]) {
        break;
      }
      row += 1;
    }

    player.jump_row = row;
    player.y_speed = this.config.jump.initial_speed[row];
    player.y_force = this.config.jump.initial_force[row];
    player.y_sub = 0;
    player.hold_gravity = this.config.jump.hold_gravity[row];
    player.fall_gravity = this.config.jump.fall_gravity[row];
    player.jump_origin_y = player.y;
    player.grounded = false;
    player.jump_state = 'jumping';
  }

  applyVertical(player, input) {
    if (player.grounded) {
      player.ay = 0;
      player.y_speed = 0;
      player.y_force = 0;
      return;
    }

    const jump_held_both = input.jump && player.jump_held_previous;
    const risen = player.jump_origin_y - player.y;
    const still_rising = player.y_speed < 0;
    const keep_hold_gravity =
      still_rising &&
      (jump_held_both || risen < this.config.jump.min_rise_before_release);
    const gravity = keep_hold_gravity ? player.hold_gravity : player.fall_gravity;

    player.ay = gravity / 256;

    let packed = (player.y_speed << 8) + player.y_force;
    packed += gravity;
    player.y_speed = packed >> 8;
    player.y_force = packed & 0xff;

    if (
      player.y_speed > this.config.jump.max_fall_speed ||
      (player.y_speed === this.config.jump.max_fall_speed &&
        player.y_force >= this.config.jump.max_fall_force)
    ) {
      player.y_speed = this.config.jump.max_fall_speed;
      player.y_force = this.config.jump.max_fall_force;
    }
  }

  integrate(player) {
    // Horizontal subspeed does not move the player; only the high byte does.
    player.x += player.x_speed / 16;

    player.y_sub += player.y_force;
    let y_carry = 0;
    if (player.y_sub > 255) {
      y_carry = Math.floor(player.y_sub / 256);
      player.y_sub %= 256;
    }
    player.y += player.y_speed + y_carry;
  }

  updateStates(player, input) {
    const direction = input.horizontalDirection();
    const abs_speed = Math.abs(player.x_speed);
    const running = input.run || player.running_timer > 0 || player.running_speed;

    if (!player.grounded) {
      player.movement_state = running ? 'air-run' : 'air';
    } else if (direction !== 0 && player.x_speed !== 0 && direction !== Math.sign(player.x_speed)) {
      player.movement_state = 'skid';
    } else if (abs_speed === 0) {
      player.movement_state = 'idle';
    } else if (running && abs_speed > this.config.horizontal.walk_max_speed) {
      player.movement_state = 'run';
    } else {
      player.movement_state = 'walk';
    }

    if (player.grounded) {
      player.jump_state = 'grounded';
    } else if (player.y_speed < 0 && input.jump) {
      player.jump_state = 'jump-held';
    } else if (player.y_speed < 0) {
      player.jump_state = 'jump-released';
    } else {
      player.jump_state = 'falling';
    }
  }

  debugSnapshot(player) {
    return {
      x: player.x,
      y: player.y,
      vx: player.horizontalSpeedPixels(),
      vy: player.verticalSpeedPixels(),
      ax: player.ax,
      ay: player.ay,
      grounded: player.grounded,
      movement_state: player.movement_state,
      jump_state: player.jump_state
    };
  }
}

module.exports = PhysicsController;
