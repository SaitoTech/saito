const SaitoOverlay = require('../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const TwitterTemplate = require('./twitter.template');

class TwitterOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
  }

  render() {
    const twitter = this.mod.twitter;
    this.overlay.showClosable(TwitterTemplate(twitter), () => {
      if (twitter.on_status === this.paint) twitter.on_status = null;
    });
    twitter.on_status = this.paint;
    this.attachEvents();
    twitter.configure();
  }

  attachEvents() {
    const root = document.querySelector('.videocall-twitter');
    if (!root || root.dataset.bound === 'yes') return;
    root.dataset.bound = 'yes';
    const twitter = this.mod.twitter;
    root.querySelector('[data-twitter-copy]')?.addEventListener('click', () => {
      this.onCopy(root, twitter.playlistUrl());
    });
    root.querySelector('[data-twitter-action]')?.addEventListener('click', () => {
      const button = TwitterTemplate.buttonState(twitter);
      if (button.mode === 'stop') {
        twitter.stopBroadcast();
        return;
      }
      if (button.mode === 'start') twitter.startBroadcast();
    });
  }

  onCopy(root, url) {
    if (!url || !navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(url).then(() => {
      const icon = root.querySelector('[data-twitter-copy] i');
      icon?.classList.remove('fa-copy');
      icon?.classList.add('fa-check');
      const tell = globalThis.siteMessage || this.app.browser?.siteMessage;
      if (typeof tell === 'function') tell('Link copied.', 2000);
      setTimeout(() => {
        icon?.classList.remove('fa-check');
        icon?.classList.add('fa-copy');
      }, 1600);
    }).catch(() => {});
  }

  paint = () => {
    const root = document.querySelector('.videocall-twitter');
    const twitter = this.mod.twitter;
    if (!root || !twitter) return;
    const view = TwitterTemplate.presentation(twitter);
    const button_state = TwitterTemplate.buttonState(twitter);
    if (root.getAttribute('data-presentation') !== view) root.setAttribute('data-presentation', view);
    const detail = root.querySelector('[data-twitter-detail]');
    if (detail) detail.textContent = twitter.detail || 'Connecting to Saito server...';
    const error = root.querySelector('[data-twitter-error]');
    if (error) error.textContent = twitter.detail || 'The stream could not be started.';
    const input = root.querySelector('[name="twitter-playlist"]');
    const url = twitter.playlistUrl();
    if (input && input.value !== url) input.value = url;
    const copy = root.querySelector('[data-twitter-copy]');
    if (copy) copy.disabled = !url;
    const button = root.querySelector('[data-twitter-action]');
    if (button) {
      button.textContent = button_state.label;
      button.disabled = button_state.disabled;
      button.setAttribute('data-twitter-mode', button_state.mode);
    }
  };
}

module.exports = TwitterOverlay;
