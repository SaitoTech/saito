const SaitoOverlay = require('../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const DestinationTemplate = require('./streaming-destination.template');

class StreamingDestination {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
  }

  render() {
    this.mod.streaming_destination = this;
    this.overlay.showClosable(DestinationTemplate(this.mod.streamingAvailability?.() || {}), () => {
      if (this.mod.streaming_destination === this) this.mod.streaming_destination = null;
    });
    this.attach();
  }

  attach() {
    const root = document.querySelector('.stream-destination');
    if (!root || root.dataset.bound === 'yes') return;
    root.dataset.bound = 'yes';
    root.addEventListener('click', (event) => {
      const row = event.target?.closest?.('[data-destination]');
      if (!row || row.hidden) return;
      this.choose(row.getAttribute('data-destination'));
    });
  }

  choose(kind) {
    const available = this.mod.streamingAvailability?.() || { youtube: false, twitter: false };
    if (kind === 'youtube' && !available.youtube) return;
    if (kind === 'twitter' && !available.twitter) return;
    const setup = this.mod.swarmcasts?.setup;
    this.overlay.close();
    if (kind === 'youtube') setup?.openYoutube?.();
    else setup?.openTwitter?.();
  }

  refresh() {
    const root = document.querySelector('.stream-destination');
    if (!root) return;
    const available = this.mod.streamingAvailability?.() || { youtube: false, twitter: false };
    if (!available.youtube && !available.twitter) {
      this.overlay.close();
      return;
    }
    const youtube = root.querySelector('[data-destination="youtube"]');
    const twitter = root.querySelector('[data-destination="twitter"]');
    if (youtube) youtube.hidden = !available.youtube;
    if (twitter) twitter.hidden = !available.twitter;
  }
}

module.exports = StreamingDestination;
