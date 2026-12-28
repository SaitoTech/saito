const youtubeIcon = `
  <svg class="stream-destination-mark stream-destination-youtube" viewBox="0 0 28 20" aria-hidden="true">
    <rect width="28" height="20" rx="5" fill="#FF0000"></rect>
    <path d="M11.2 5.6v8.8l7.6-4.4-7.6-4.4z" fill="#fff"></path>
  </svg>`;

const twitterIcon = `
  <svg class="stream-destination-mark stream-destination-x" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M14.3 10.2 21.6 2h-1.7l-6.3 7.1L8.4 2H2.2l7.6 11.1L2.2 22h1.7l6.7-7.6L15.2 22h6.2l-7.1-11.8Zm-2.4 2.7-.8-1.1L4.6 3.4h2.6l5 7.1.8 1.1 6.4 9.1h-2.6l-5.3-7.8Z"></path>
  </svg>`;

function row(kind, title, detail, icon, shown) {
  return `
    <button type="button" class="stream-destination-row" data-destination="${kind}" ${shown ? '' : 'hidden'}>
      <span class="stream-destination-icon">${icon}</span>
      <span class="stream-destination-copy">
        <strong>${title}</strong>
        <span>${detail}</span>
      </span>
      <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
    </button>`;
}

module.exports = (available = {}) => `
  <section class="stream-destination saito-overlay-form retain-surface" aria-labelledby="stream-destination-title">
    <header class="saito-overlay-form-header">
      <h2 id="stream-destination-title" class="saito-overlay-form-header-title">Streaming destination</h2>
    </header>
    <p class="stream-destination-lead">Choose where you want to stream your Saito video call.</p>
    <div class="stream-destination-list">
      ${row('youtube', 'Stream via YouTube', 'Stream to YouTube using your Saito account.', youtubeIcon, available.youtube === true)}
      ${row('twitter', 'Stream via X (Twitter)', 'Stream to X using an HLS source.', twitterIcon, available.twitter === true)}
    </div>
  </section>`;
