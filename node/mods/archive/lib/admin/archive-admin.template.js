function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) {
    return 'Unavailable';
  }
  if (n < 1024) {
    return `${n} bytes`;
  }
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const shown = Math.round(value * 10) / 10;
  return `${shown} ${units[unit]} (${n} bytes)`;
}

function formatCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : 'Unavailable';
}

function formatTime(ms) {
  const n = Number(ms);
  if (!n) {
    return 'Not yet recorded';
  }
  const date = new Date(n);
  return Number.isNaN(date.getTime()) ? 'Not yet recorded' : date.toISOString();
}

function stat(label, value) {
  return `<div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)"><label>${escapeHtml(label)}</label><div>${escapeHtml(value)}</div></div>`;
}

function measurement(label, record, empty) {
  if (!record?.available) {
    return stat(label, record?.reason || empty);
  }
  return stat(label, formatBytes(record.bytes));
}

module.exports = function ArchiveAdminTemplate(state = {}) {
  const config = state.config || {};
  const summary = config.summary || {};
  const database = config.database || {};
  const files = config.files || {};
  const countsAvailable = summary.available === true;
  const count = (value) => (countsAvailable ? formatCount(value) : summary.reason || 'Unavailable');
  const databaseFiles = database.available && database.files?.length ? database.files.join(', ') : '';
  const notice = state.notice ? `<p>${escapeHtml(state.notice)}</p>` : '';
  const error = state.error ? `<p>${escapeHtml(state.error)}</p>` : '';

  return `
    <div class="admin-archive-panel">
      ${error}
      ${notice}
      <div class="admin-server">
        <h2>Retention Policy</h2>
        <div class="admin-server-fields">
          <div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)">
            <label for="archive-public-days">Public transaction retention (days)</label>
            <input id="archive-public-days" class="admin-input" type="number" min="1" max="3650" step="1" value="${escapeHtml(config.public_days ?? '')}">
          </div>
          <div class="server-stat" style="grid-template-columns: minmax(220px, 38%) minmax(0, 1fr)">
            <label for="archive-private-days">Private transaction retention (days)</label>
            <input id="archive-private-days" class="admin-input" type="number" min="1" max="3650" step="1" value="${escapeHtml(config.private_days ?? '')}">
          </div>
        </div>
        <p style="margin-top:16px">Saved public retention: ${escapeHtml(formatCount(config.public_days))} days. Saved private retention: ${escapeHtml(formatCount(config.private_days))} days.</p>
        <button id="archive-retention-save" class="admin-button" type="button" ${state.saving ? 'disabled' : ''}>Save</button>
      </div>
      <div class="admin-server">
        <h2>Storage Overview</h2>
        <div class="admin-server-fields">
          ${stat('Stored transactions', count(summary.tx_count))}
          ${stat('Preserved transactions', count(summary.preserved_count))}
          ${stat('Private transactions', count(summary.private_count))}
          ${stat('Flagged transactions', count(summary.flagged_count))}
          ${stat('Recorded payload size', countsAvailable ? formatBytes(summary.payload_bytes) : count(summary.payload_bytes))}
          ${measurement('Database size', database, 'Database size is unavailable.')}
          ${stat('Database files', databaseFiles || (database.reason || 'Unavailable'))}
          ${stat('Database rows', count(summary.database_rows))}
          ${measurement('Archive directory size', files, 'Archive directory size is unavailable.')}
          ${stat('Archive directory files', files.available ? formatCount(files.files) : files.reason || 'Unavailable')}
          ${stat('Archive directory path', config.directory || 'Not configured')}
          ${stat('Last pruning', formatTime(config.last_prune))}
          ${stat('Pruning frequency', config.prune_frequency || 'Once per day')}
        </div>
        <p style="margin-top:16px">Recorded payload size is the sum of stored transaction payloads, not disk usage. Database size and archive directory size are filesystem measurements.</p>
      </div>
    </div>
  `;
};
