const PhysicsDebugTemplate = require('./physics-debug.template');

class PhysicsDebug {
  constructor(app, mod, container = '.game01-stage') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.visible = false;
  }

  render() {
    const host = document.querySelector(this.container);
    if (!host) {
      return;
    }

    host.querySelector('.physics-debug')?.remove();
    host.insertAdjacentHTML('beforeend', PhysicsDebugTemplate());
    this.syncVisibility();
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this.syncVisibility();
  }

  toggle() {
    this.setVisible(!this.visible);
    return this.visible;
  }

  syncVisibility() {
    const panel = document.querySelector(`${this.container} .physics-debug`);
    if (!panel) {
      return;
    }
    panel.hidden = !this.visible;
  }

  update(snapshot) {
    if (!this.visible) {
      return;
    }

    const panel = document.querySelector(`${this.container} .physics-debug`);
    if (!panel) {
      return;
    }

    const format = (value, digits = 3) =>
      typeof value === 'number' ? value.toFixed(digits) : String(value ?? '—');

    const set = (field, value) => {
      const node = panel.querySelector(`[data-field="${field}"]`);
      if (node) {
        node.textContent = value;
      }
    };

    set('x', format(snapshot.x));
    set('y', format(snapshot.y));
    set('vx', format(snapshot.vx));
    set('vy', format(snapshot.vy));
    set('ax', format(snapshot.ax, 4));
    set('ay', format(snapshot.ay, 4));
    set('grounded', snapshot.grounded ? 'yes' : 'no');
    set('movement_state', snapshot.movement_state || 'idle');
    set('jump_state', snapshot.jump_state || 'grounded');
  }

  destroy() {
    document.querySelector(`${this.container} .physics-debug`)?.remove();
  }
}

module.exports = PhysicsDebug;
