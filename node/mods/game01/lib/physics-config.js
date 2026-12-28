/**
 * Central physics configuration for Game01.
 *
 * Values are an independently tuned movement model inspired by observed
 * 1980s platform-game behaviour. Units follow a 60 Hz frame:
 *   - horizontal speed: 1/16 pixel per frame
 *   - horizontal force: 1/256 of that speed unit
 *   - vertical speed: whole pixels per frame, plus 1/256 pixel force
 *
 * Tune these numbers without changing the physics controller.
 */
module.exports = {
  timestep_hz: 60,
  timestep_ms: 1000 / 60,

  world: {
    width: 256,
    height: 240,
    ground_y: 208
  },

  player: {
    collision_width: 12,
    collision_height: 16,
    sprite_width: 16,
    sprite_height: 16,
    sprite_offset_x: -2,
    sprite_offset_y: 0,
    start_x: 122,
    start_y: 192
  },

  horizontal: {
    walk_max_speed: 24,
    run_max_speed: 40,
    run_speed_threshold: 28,
    air_fast_threshold: 25,
    running_timer_frames: 10,
    // Mario-style friction/acceleration table, indexed by movement context.
    friction_data: [0xe4, 0x98, 0xd0]
  },

  jump: {
    // Absolute horizontal speed thresholds, in 1/16 px/frame.
    speed_thresholds: [9, 16, 25, 28],
    initial_speed: [-4, -4, -4, -5, -5],
    initial_force: [0x00, 0x00, 0x00, 0x00, 0x00],
    hold_gravity: [0x20, 0x20, 0x1e, 0x28, 0x28],
    fall_gravity: [0x70, 0x70, 0x60, 0x90, 0x90],
    min_rise_before_release: 1,
    max_fall_speed: 4,
    max_fall_force: 0x80
  }
};
