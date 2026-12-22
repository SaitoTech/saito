const text = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (character) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
  });

function presentation(youtube) {
  const state = youtube?.state;
  if (state === 'starting' || state === 'stopping') return 'starting';
  if (state === 'broadcasting') return 'live';
  return 'setup';
}

function buttonState(state) {
  if (state === 'preparing') return { label: 'Preparing…', disabled: true, mode: 'pending' };
  if (state === 'stopping') return { label: 'Stopping…', disabled: true, mode: 'pending' };
  if (state === 'starting' || state === 'broadcasting') return { label: 'Stop Streaming', disabled: false, mode: 'stop' };
  return { label: 'Start Streaming', disabled: false, mode: 'start' };
}

function statusLine(youtube) {
  const detail = String(youtube?.detail || '').trim();
  if (presentation(youtube) === 'starting') return detail || 'Starting the YouTube stream...';
  const waiting = !detail || detail === 'Paste the HLS stream URL from YouTube Studio.';
  const message = waiting ? 'waiting for Youtube HLS stream URL...' : detail;
  return `Status: ${message}`;
}

module.exports = (youtube) => {
  const view = presentation(youtube);
  const button = buttonState(youtube.state);
  const lockUrl = button.mode !== 'start';
  return `
    <section class="saito-overlay-form retain-surface videocall-youtube" data-presentation="${view}" aria-labelledby="videocall-youtube-title">
      <header class="saito-overlay-form-header">
        <h2 id="videocall-youtube-title" class="saito-overlay-form-header-title">Stream via YouTube</h2>
      </header>
      <div class="videocall-youtube-panel" data-panel="setup">
        <label class="videocall-youtube-field">
          <span>HLS stream URL</span>
          <input class="saito-input" name="youtube-ingestion" type="text" autocomplete="off" spellcheck="false" placeholder="https://a.upload.youtube.com/http_upload_hls?..." value="${text(youtube.savedIngestion?.() || '')}" ${lockUrl ? 'disabled' : ''}>
        </label>
        <p class="videocall-youtube-status" data-youtube-state="${text(youtube.state)}" data-youtube-setup-detail>${text(statusLine(youtube))}</p>
      </div>
      <div class="videocall-youtube-panel videocall-youtube-stage" data-panel="starting">
        <i class="fa-solid fa-spinner fa-spin videocall-youtube-spinner" aria-hidden="true"></i>
        <p class="videocall-youtube-status" data-youtube-detail>${text(statusLine(youtube))}</p>
      </div>
      <div class="videocall-youtube-panel videocall-youtube-stage" data-panel="live">
        <p class="videocall-youtube-status" data-youtube-live-detail>${text(youtube?.detail || 'YouTube is receiving your stream.')}</p>
      </div>
      <div class="saito-button-row videocall-youtube-actions">
        <button type="button" class="saito-button-primary" data-youtube-action data-youtube-mode="${button.mode}" ${button.disabled ? 'disabled' : ''}>${text(button.label)}</button>
      </div>
    </section>`;
};

module.exports.presentation = presentation;
module.exports.buttonState = buttonState;
module.exports.statusLine = statusLine;
