module.exports = (app, mod) => {
  let days = Math.round(mod.prune_public_ts / (24 * 60 * 60 * 1000));
  if (!(days > 0)) {
    days = 1;
  }

  return `
    <fieldset class="saito-grid archive-settings">
      <legend class="settings-label">Storage Settings</legend>
      <input class="saito-input" type="number" id="archive-prune-public-days" min="1" step="1" value="${days}">
      <label for="archive-prune-public-days">days to save local copies of non-financial transactions / data</label>
    </fieldset>
  `;
};
