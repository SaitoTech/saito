const SaitoOverlay = require('../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const YoutubeTemplate = require('./youtube.template');

class YoutubeOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
  }

  render() {
    const youtube = this.mod.youtube;
    const state = youtube?.state;
    this.stayOpen = state === 'broadcasting' || state === 'stopping';
    console.info('[Videocall:YouTube]', 'overlay opened', { state });
    this.overlay.showClosable(YoutubeTemplate(youtube), () => {
      if (youtube.onstatus === this.paint) youtube.onstatus = null;
    });
    youtube.onstatus = this.paint;
    this.attach();
    const input = document.querySelector('.videocall-youtube [name="youtube-ingestion"]');
    if (input && !input.disabled && !input.value) input.focus();
    youtube.configure();
    this.paint();
  }

  attach() {
    const root = document.querySelector('.videocall-youtube');
    if (!root || root.dataset.bound === 'yes') return;
    root.dataset.bound = 'yes';
    const youtube = this.mod.youtube;
    const input = root.querySelector('[name="youtube-ingestion"]');
    input?.addEventListener('change', () => youtube.rememberIngestion(input.value));
    root.querySelector('[data-youtube-action]')?.addEventListener('click', () => {
      const button = YoutubeTemplate.buttonState(youtube.state);
      console.info('[Videocall:YouTube]', 'action button clicked', { state: youtube.state, mode: button.mode });
      if (button.mode === 'stop') {
        youtube.stopBroadcast();
        return;
      }
      if (button.mode !== 'start') return;
      this.stayOpen = false;
      const url = root.querySelector('[name="youtube-ingestion"]')?.value || '';
      youtube.startBroadcast(url);
    });
  }

  paint = () => {
    const root = document.querySelector('.videocall-youtube');
    const youtube = this.mod.youtube;
    if (!root || !youtube) return;
    if (youtube.state === 'broadcasting' && !this.stayOpen) {
      this.stayOpen = true;
      console.info('[Videocall:YouTube]', 'overlay closed because YouTube accepted the stream');
      this.overlay.close();
      return;
    }
    const view = YoutubeTemplate.presentation(youtube);
    const buttonState = YoutubeTemplate.buttonState(youtube.state);
    if (root.getAttribute('data-presentation') !== view) root.setAttribute('data-presentation', view);
    const setupDetail = root.querySelector('[data-youtube-setup-detail]');
    if (setupDetail) {
      setupDetail.setAttribute('data-youtube-state', youtube.state);
      setupDetail.textContent = YoutubeTemplate.statusLine(youtube);
    }
    const detail = root.querySelector('[data-youtube-detail]');
    if (detail) detail.textContent = YoutubeTemplate.statusLine(youtube);
    const live = root.querySelector('[data-youtube-live-detail]');
    if (live) live.textContent = youtube.detail || 'YouTube is receiving your stream.';
    const input = root.querySelector('[name="youtube-ingestion"]');
    if (input) input.disabled = buttonState.mode !== 'start';
    const button = root.querySelector('[data-youtube-action]');
    if (button) {
      button.textContent = buttonState.label;
      button.disabled = buttonState.disabled;
      button.setAttribute('data-youtube-mode', buttonState.mode);
    }
  };
}

module.exports = YoutubeOverlay;
