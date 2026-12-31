const SaitoOverlay = require('../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const VideoCallSettingsTemplate = require('./layout.template');

class VideoCallSettings {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.saitoOverlay = new SaitoOverlay(app, mod);
  }

  render() {
    this.saitoOverlay.show(VideoCallSettingsTemplate(this.mod, this.app));
    this.mod.loadSettings('.videocall-settings-content');

    this.attachEvents();
  }

  attachEvents() {
    const root = document.querySelector('.videocall-settings-modal');

    Array.from(root.querySelectorAll('.videocall-option-input')).forEach((option) => {
      option.onchange = (e) => {
        let choice = e.currentTarget.getAttribute('value');
        this.mod.CallInterface?.switchLayout?.(choice);

        this.app.options.stun.settings.layout = choice;
        this.app.storage.saveOptions();
      };
    });

    const presentation = root.querySelector('input[name="videocall-presentation"]');
    if (presentation) {
      presentation.onchange = (e) => {
        const choice = e.currentTarget.checked ? 'embedded' : 'standalone';
        this.mod.savePresentation(choice);
        this.mod.activePresentation = choice;
        const session = this.app.options?.videocall?.session;
        if (session?.status === 'live' && session.call_id) {
          session.presentation = choice;
        }
        this.app.storage.saveOptions();
        window.location.reload();
      };
    }
  }
}

module.exports = VideoCallSettings;
