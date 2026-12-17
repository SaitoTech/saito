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
  const selected = config.provider || 'manual';
  const options = providers
    .map((name) => {
      const label = name === 'manual' ? 'Manual' : name;
      return `<option value="${escapeHtml(name)}"${name === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    })
    .join('');
  const notice = state.notice ? `<p>${escapeHtml(state.notice)}</p>` : '';
  const error = state.error ? `<p>${escapeHtml(state.error)}</p>` : '';

  return `
    <div class="admin-gamebot-panel">
      ${error}
      ${notice}
      <div class="admin-server">
        <h2>Inference</h2>
        <p>Codex uses the server account's existing CLI login. Credentials are not stored here. Responses wait for approval before they are played.</p>
        <div class="admin-server-fields">
          <div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)">
            <label for="gamebot-provider">Provider</label>
            <select id="gamebot-provider" class="admin-input">${options}</select>
          </div>
          <div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)">
            <label for="gamebot-executable">Codex executable</label>
            <input id="gamebot-executable" class="admin-input" type="text" value="${escapeHtml(codex.executable || 'codex')}" placeholder="codex">
          </div>
          <div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)">
            <label for="gamebot-model">Codex model</label>
            <input id="gamebot-model" class="admin-input" type="text" value="${escapeHtml(codex.model || '')}" placeholder="CLI default">
          </div>
          <div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)">
            <label for="gamebot-timeout">Timeout (ms)</label>
            <input id="gamebot-timeout" class="admin-input" type="number" min="1000" max="3600000" step="1000" value="${escapeHtml(codex.timeout ?? 120000)}">
          </div>
          <div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)">
            <label for="gamebot-review">Require approval</label>
            <input id="gamebot-review" type="checkbox"${config.review === false ? '' : ' checked'}>
          </div>
          <div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)">
            <label for="gamebot-expose">Expose inference to remote clients</label>
            <input id="gamebot-expose" type="checkbox"${config.expose === true ? ' checked' : ''}>
          </div>
        </div>
        <button id="gamebot-provider-save" class="saito-button-primary" type="button"${state.saving ? ' disabled' : ''}>Save</button>
      </div>
    </div>
  `;
};
