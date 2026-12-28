module.exports = (app, key) => {
  const id = app.browser.escapeHTML(key);
  const username = app.browser.escapeHTML(app.keychain.returnUsername(key));
  return `<span class="saito-mention saito-address" data-id="${id}">${username}</span>`;
};
