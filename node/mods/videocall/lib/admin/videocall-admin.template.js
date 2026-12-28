module.exports = (view = {}) => {
  const escape = (value) =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const enabled = view.enabled === true;
  const twitter_enabled = view.twitter_enabled === true;

  return `
    <div class="admin-videocall">
      <h1>Videocall</h1>
      ${view.error ? `<p class="admin-store-error">${escape(view.error)}</p>` : ''}
      <label class="admin-store-toggle">
        <input type="checkbox" data-action="toggle-youtube-relay" ${enabled ? 'checked' : ''} ${view.loading ? 'disabled' : ''} />
        <span>YouTube HLS Relay</span>
      </label>
      <p class="admin-store-copy">Allow this server to provide YouTube HLS upload relay services to connected Videocall clients.</p>
      <label class="admin-store-toggle">
        <input type="checkbox" data-action="toggle-twitter-relay" ${twitter_enabled ? 'checked' : ''} ${view.loading ? 'disabled' : ''} />
        <span>Twitter HLS Relay</span>
      </label>
      <p class="admin-store-copy">Allow this server to provide Twitter HLS relay services to connected Videocall clients. Reconnect after changing this.</p>
    </div>
  `;
};
