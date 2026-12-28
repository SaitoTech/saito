module.exports = (snapshot = {}) => {
  const format = (value, digits = 3) =>
    typeof value === 'number' ? value.toFixed(digits) : String(value ?? '—');

  return `
    <div class="physics-debug" hidden>
      <div class="header">Physics</div>
      <dl>
        <div><dt>X</dt><dd data-field="x">${format(snapshot.x)}</dd></div>
        <div><dt>Y</dt><dd data-field="y">${format(snapshot.y)}</dd></div>
        <div><dt>VX</dt><dd data-field="vx">${format(snapshot.vx)}</dd></div>
        <div><dt>VY</dt><dd data-field="vy">${format(snapshot.vy)}</dd></div>
        <div><dt>AX</dt><dd data-field="ax">${format(snapshot.ax, 4)}</dd></div>
        <div><dt>AY</dt><dd data-field="ay">${format(snapshot.ay, 4)}</dd></div>
        <div><dt>Ground</dt><dd data-field="grounded">${snapshot.grounded ? 'yes' : 'no'}</dd></div>
        <div><dt>Move</dt><dd data-field="movement_state">${snapshot.movement_state || 'idle'}</dd></div>
        <div><dt>Jump</dt><dd data-field="jump_state">${snapshot.jump_state || 'grounded'}</dd></div>
      </dl>
    </div>
  `;
};
