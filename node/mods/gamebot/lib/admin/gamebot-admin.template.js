function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = function GameBotAdminTemplate(state = {}) {
  const config = state.config || {};
  const codex = config.codex || {};
  const providers = Array.isArray(config.providers) ? config.providers : ['manual', 'codex'];
  const selected = config.provider || 'codex';
  const options = providers
    .map((name) => {
      const label = name === 'manual' ? 'Manual' : name;
      return `<option value="${escapeHtml(name)}"${name === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    })
    .join('');
  const error = state.error ? escapeHtml(state.error) : '';

  return `
    <div class="admin-gamebot-panel">
      <p class="admin-gamebot-error" id="gamebot-admin-error">${error}</p>
      <div class="admin-server">
        <h2>Inference Provider</h2>
        <div class="admin-server-fields">
          <div class="server-stat">
            <label for="gamebot-provider">Provider</label>
            <select id="gamebot-provider" class="admin-input">${options}</select>
          </div>
          <div class="server-stat">
            <label for="gamebot-enabled">Enable Codex</label>
            <input id="gamebot-enabled" type="checkbox"${config.enabled === false ? '' : ' checked'}>
          </div>
          <div class="server-stat">
            <label for="gamebot-executable">Codex executable</label>
            <input id="gamebot-executable" class="admin-input" type="text" value="${escapeHtml(codex.executable || 'codex')}" placeholder="codex">
          </div>
          <div class="server-stat">
            <label for="gamebot-model">Codex model</label>
            <input id="gamebot-model" class="admin-input" type="text" value="${escapeHtml(codex.model || '')}" placeholder="CLI default">
          </div>
          <div class="server-stat">
            <label for="gamebot-timeout">Timeout (ms)</label>
            <input id="gamebot-timeout" class="admin-input" type="number" min="1000" max="3600000" step="1000" value="${escapeHtml(codex.timeout ?? 120000)}">
          </div>
          <div class="server-stat">
            <label for="gamebot-review">Require approval</label>
            <input id="gamebot-review" type="checkbox"${config.review === false ? '' : ' checked'}>
          </div>
          <div class="server-stat">
            <label for="gamebot-expose">Expose inference to remote clients</label>
            <input id="gamebot-expose" type="checkbox"${config.expose === false ? '' : ' checked'}>
          </div>
        </div>
      </div>
    </div>
  `;
};
