/**
 * Abstract game input. Keyboard, and later local keyword spotting, write
 * into this object. The physics controller never reads devices directly.
 */
class InputState {
  constructor() {
    this.left = false;
    this.right = false;
    this.jump = false;
    this.run = false;
    this.stop = false;
    this.jump_pressed = false;
    this.jump_was_down = false;
  }

  beginFrame() {
    this.jump_pressed = this.jump && !this.jump_was_down;
  }

  endFrame() {
    this.jump_was_down = this.jump;
  }

  horizontalDirection() {
    if (this.stop) {
      return 0;
    }
    if (this.left && !this.right) {
      return -1;
    }
    if (this.right && !this.left) {
      return 1;
    }
    return 0;
  }

  applyAction(action, pressed) {
    if (action === 'left') {
      this.left = pressed;
    } else if (action === 'right') {
      this.right = pressed;
    } else if (action === 'jump') {
      this.jump = pressed;
    } else if (action === 'run') {
      this.run = pressed;
    } else if (action === 'stop') {
      this.stop = pressed;
    }
  }
}

module.exports = InputState;
