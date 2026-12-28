module.exports = () => {
  return `
    <div class="game01">
      <header class="hero">
        <div class="brand">
          <span class="mark">01</span>
          <div>
            <p class="eyebrow">Popup Chinese arcade lab</p>
            <h1>Game 01</h1>
          </div>
        </div>
        <p class="lede">A classic-style platform experiment. Move, jump, and feel the weight of the run.</p>
      </header>

      <div class="layout">
        <section class="game01-stage">
          <div class="stage-bar">
            <div class="pips" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
            <button type="button" class="debug-toggle" aria-pressed="false">Physics debug</button>
          </div>
        </section>

        <aside class="game01-sidebar">
          <section class="controls">
            <h2>Controls</h2>
            <ul>
              <li><kbd>←</kbd><kbd>A</kbd> Move left</li>
              <li><kbd>→</kbd><kbd>D</kbd> Move right</li>
              <li><kbd>Shift</kbd> Run</li>
              <li><kbd>Space</kbd><kbd>Z</kbd><kbd>↑</kbd> Jump</li>
              <li>Say <kbd>跳</kbd> Jump</li>
              <li>Say <kbd>左</kbd> / <kbd>右</kbd> Move</li>
              <li>Say <kbd>快跑</kbd> Run</li>
              <li>Say <kbd>停</kbd> Stop</li>
              <li><kbd>F3</kbd> Toggle debug</li>
            </ul>
            <p class="tip">Hold jump to rise higher. Faster take-offs jump farther and taller.</p>
          </section>
        </aside>
      </div>
    </div>
  `;
};
