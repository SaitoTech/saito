const SaitoOverlay = require('../saito-overlay/saito-overlay');
const SaitoCalendarEventTemplate = require('./saito-calendar-event-link.template.js');

class SaitoCalendarEvent {
  static parseInvite(app, invite) {
    try {
      // Older links used raw Base64, so URLSearchParams decoded "+" as a space.
      const encoded = invite.replace(/ /g, '+');
      const decoded = app.crypto.base64ToString(encoded);
      if (app.crypto.stringToBase64(decoded) !== encoded) {
        return null;
      }

      const {
        publicKey,
        identifier,
        startTime,
        duration,
        description = '',
        link
      } = JSON.parse(decoded);
      if (
        !app.crypto.isPublicKey(publicKey) ||
        typeof identifier !== 'string' ||
        typeof description !== 'string' ||
        !Number.isSafeInteger(startTime) ||
        !Number.isFinite(new Date(startTime).getTime()) ||
        typeof link !== 'string'
      ) {
        return null;
      }

      // The schedule wizard uses labels such as "30 minutes".
      if (typeof duration === 'string') {
        if (!/^[1-9]\d*( minutes?)?$/.test(duration)) return null;
      } else if (!Number.isSafeInteger(duration) || duration <= 0) {
        return null;
      }

      const url = new URL(link);
      if (!['https:', 'http:'].includes(url.protocol)) {
        return null;
      }

      // Never merge arbitrary invitation properties into a keychain record.
      return {
        publicKey,
        identifier,
        startTime,
        duration,
        description,
        link: url.href,
        type: 'event',
        mod: 'videocall'
      };
    } catch {
      return null;
    }
  }

  constructor(app, mod, event) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
    this.event = event;
    this.interval = null;
  }

  render() {
    this.overlay.show(SaitoCalendarEventTemplate(this.app, this.event), () => {
      if (this.interval) {
        clearInterval(this.interval);
      }
    });

    const url = new URL(window.location.href);
    url.searchParams.delete('event');
    window.history.replaceState(window.history.state, '', url);
    this.attachEvents();
  }

  attachEvents() {
    this.updateButtonState();
    this.interval = setInterval(() => this.updateButtonState(), 1000);

    const joinButton = document.getElementById('enter-call-button');
    if (joinButton) {
      joinButton.addEventListener('click', () => {
        this.saveReminder();
        this.overlay.close();
        navigateWindow(this.event.link);
      });
    }

    const bookmark = document.getElementById('add-to-calendar');
    if (bookmark) {
      bookmark.onclick = (e) => {
        this.saveReminder();
        this.overlay.close();
      };
    }
  }

  saveReminder() {
    const { publicKey } = this.event;
    // An unsigned invite cannot authorize changes to an existing contact or meeting.
    if (this.app.keychain.returnKey(publicKey, true)) {
      return;
    }
    this.app.keychain.addKey(publicKey, this.event);
    this.app.keychain.addWatchedPublicKey(publicKey);
  }

  updateButtonState() {
    const joinButton = document.querySelector('.time-to-call');
    const now = new Date().getTime();

    let startTime_in_ms = new Date(this.event.startTime).getTime();

    if (now < startTime_in_ms) {
      const timeLeft = this.getTimeLeft(now, startTime_in_ms);
      joinButton.textContent = `Call starts in ${timeLeft}`;
    }
  }

  getTimeLeft(now, start) {
    const diff = start - now;
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds
      .toString()
      .padStart(2, '0')}`;
  }
}

module.exports = SaitoCalendarEvent;
