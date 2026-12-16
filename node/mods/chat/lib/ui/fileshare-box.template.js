module.exports = (box) => {
  const file = box.record?.file || {};
  const session = box.session;
  const app = box.app;
  const safeName = app.browser.escapeHTML(file.name || 'file');
  const size = box.mod.fileshare.calcSize(file.size || 0);
  const incoming = file.direction === 'in';
  const state = file.state || 'pending';
  const connected = !!session?.connected;
  const percent = session
    ? incoming
      ? Number(session.stats?.percentage || 0)
      : Number(session.ackPercent || 0)
    : 0;
  const speed = session?.stats?.speed || '';
  const width = Math.max(0, Math.min(100, percent));

  let status = 'Waiting for a response';
  if (incoming && state === 'pending') {
    status = connected ? 'Accept this file?' : 'Connecting…';
  } else if (!incoming && state === 'pending') {
    status = connected ? 'Waiting for acceptance' : 'Connecting…';
  } else if (state === 'progress') {
    status = incoming ? 'Receiving' : 'Sending';
  } else if (state === 'rejected') {
    status = incoming ? 'You declined this file' : 'File was declined';
  } else if (state === 'complete') {
    status = incoming
      ? session?.downloadUrl
        ? 'Ready to save'
        : 'File is no longer in this session'
      : 'Sent';
  } else if (state === 'failed') {
    status = 'Transfer stopped';
  } else if (state === 'unavailable' || state === 'expired') {
    status = 'File is no longer available';
  }

  let actions = '';
  if (incoming && (state === 'pending' || state === 'rejected')) {
    actions = `
      <button type="button" class="chat-fileshare-button" data-action="reject">No</button>
      <button type="button" class="chat-fileshare-button primary" data-action="accept" ${
        connected ? '' : 'disabled'
      }>Accept</button>`;
  } else if (state === 'progress' || (state === 'pending' && !incoming)) {
    actions = `<button type="button" class="chat-fileshare-button" data-action="cancel">Cancel</button>`;
    if (state === 'progress') {
      actions += `<button type="button" class="chat-fileshare-button primary" data-action="retry">Retry</button>`;
    }
  } else if (state === 'failed') {
    actions = `<button type="button" class="chat-fileshare-button primary" data-action="retry">Retry</button>`;
  } else if (state === 'complete' && incoming && session?.downloadUrl) {
    actions = `<button type="button" class="chat-fileshare-button primary" data-action="save">Save</button>`;
  }

  const meter =
    state === 'progress' || (state === 'complete' && width > 0)
      ? `<div class="chat-fileshare-progress" aria-hidden="true"><span style="width:${width}%"></span></div>`
      : '';

  const speedHtml =
    state === 'progress' && speed
      ? `<div class="chat-fileshare-speed">${app.browser.escapeHTML(speed)}</div>`
      : '';

  return `
    <div class="chat-fileshare state-${app.browser.escapeHTML(state)} ${incoming ? 'incoming' : 'outgoing'}">
      ${meter}
      <div class="chat-fileshare-icon"><i class="fa-solid ${incoming ? 'fa-file-import' : 'fa-file-export'}"></i></div>
      <div class="chat-fileshare-copy">
        <div class="chat-fileshare-name">${safeName}</div>
        <div class="chat-fileshare-meta">${size}<span class="chat-fileshare-status">${app.browser.escapeHTML(status)}</span></div>
        ${speedHtml}
      </div>
      <div class="chat-fileshare-actions">${actions}</div>
    </div>`;
};
