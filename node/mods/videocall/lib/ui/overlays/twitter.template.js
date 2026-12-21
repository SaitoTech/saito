const text = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (character) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
  });

function presentation(twitter) {
  const state = twitter?.broadcast_state;
  const ready = twitter?.playlist_ready === true;
  if (state === 'error') return 'error';
  if (state === 'stopping' || state === 'starting' || (state === 'broadcasting' && !ready)) return 'starting';
  if (state === 'broadcasting' && ready) return 'ready';
  return 'setup';
}

function buttonState(twitter) {
  const mode = presentation(twitter);
  const url = twitter?.playlistUrl?.() || '';
  if (twitter?.broadcast_state === 'stopping') return { label: 'Stopping…', disabled: true, mode: 'pending' };
  if (mode === 'starting' || mode === 'ready') return { label: 'Stop Streaming', disabled: false, mode: 'stop' };
  return { label: 'Start Streaming', disabled: !url, mode: 'start' };
}

module.exports = (twitter) => {
  const url = twitter?.playlistUrl?.() || '';
  const view = presentation(twitter);
  const button = buttonState(twitter);
  return `
    <section class="saito-overlay-form retain-surface videocall-twitter" data-presentation="${view}" aria-labelledby="videocall-twitter-title">
      <header class="saito-overlay-form-header">
        <h2 id="videocall-twitter-title" class="saito-overlay-form-header-title">Stream via Twitter</h2>
      </header>
      <div class="videocall-twitter-panel" data-panel="setup">
        <p class="videocall-twitter-note">Add this Saito HLS URL as a source in X Media Studio Producer. You only configure the source once.</p>
        <ol class="videocall-twitter-steps">
          <li>Copy the URL.</li>
          <li>Start streaming and wait until Saito says the feed is ready.</li>
          <li>In X, select that source, preview the video, and create the broadcast.</li>
        </ol>
        <label class="videocall-twitter-field">
          <span>Saito HLS source URL</span>
          <span class="videocall-twitter-url">
            <input class="saito-input" name="twitter-playlist" type="text" readonly autocomplete="off" spellcheck="false" placeholder="Getting your link from the server…" value="${text(url)}">
            <button type="button" class="saito-icon-button" data-twitter-copy aria-label="Copy link" title="Copy link" ${url ? '' : 'disabled'}>
              <i class="fa-solid fa-copy" aria-hidden="true"></i>
            </button>
          </span>
        </label>
      </div>
      <div class="videocall-twitter-panel videocall-twitter-stage" data-panel="starting">
        <i class="fa-solid fa-spinner fa-spin videocall-twitter-spinner" aria-hidden="true"></i>
        <p class="videocall-twitter-status" data-twitter-detail>${text(twitter?.detail || 'Connecting to Saito server...')}</p>
      </div>
      <div class="videocall-twitter-panel videocall-twitter-stage" data-panel="ready">
        <span class="verify-success-mark" aria-hidden="true"><i class="fa-solid fa-check"></i></span>
        <h3 class="videocall-twitter-ready-title">You are now ready to enable streaming on X.</h3>
        <p class="videocall-twitter-note">Your Saito HLS feed is live and available to X. Go to X Media Studio Producer, select your Saito HLS source, preview the video, and create your broadcast.</p>
      </div>
      <div class="videocall-twitter-panel videocall-twitter-stage" data-panel="error">
        <p class="videocall-twitter-status" data-twitter-error>${text(twitter?.detail || 'The stream could not be started.')}</p>
      </div>
      <div class="saito-button-row videocall-twitter-actions">
        <button type="button" class="saito-button-primary" data-twitter-action data-twitter-mode="${button.mode}" ${button.disabled ? 'disabled' : ''}>${text(button.label)}</button>
      </div>
    </section>`;
};

module.exports.presentation = presentation;
module.exports.buttonState = buttonState;
