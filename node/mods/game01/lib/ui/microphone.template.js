module.exports = (status = {}) => {
  const state = status.state || 'idle';
  const label = status.label || 'Microphone idle';

  return `
    <section class="microphone" data-state="${state}">
      <div class="header">
        <h2>Voice</h2>
        <span class="status">${label}</span>
      </div>
      <p class="hint">Enable the microphone, then say <strong>跳</strong>, <strong>快跑</strong>, <strong>停</strong>, <strong>左</strong>, or <strong>右</strong>. Recognition stays on this device.</p>
      <p class="recognition">Voice commands off</p>
      <p class="heard">Say 跳, 快跑, 停, 左, or 右</p>
      <div class="commands">
        <span>跳 tiao jump</span>
        <span>快跑 run</span>
        <span>停 stop</span>
        <span>左 left</span>
        <span>右 right</span>
      </div>
      <div class="controls">
        <button type="button" class="enable">Enable microphone</button>
        <button type="button" class="disable" disabled>Stop</button>
      </div>
    </section>
  `;
};
