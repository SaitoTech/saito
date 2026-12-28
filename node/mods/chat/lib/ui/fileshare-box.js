const FileShareBoxTemplate = require('./fileshare-box.template');

class FileShareBox {
  constructor(app, mod, record, session = null) {
    this.app = app;
    this.mod = mod;
    this.record = record;
    this.session = session;
    this.root = null;
    this.throttle = false;
  }

  render(slot) {
    if (slot) {
      this.root = slot;
    }
    if (!this.root) {
      return;
    }
    this.root.innerHTML = FileShareBoxTemplate(this);
    this.attachEvents();
  }

  attachEvents() {
    if (!this.root) {
      return;
    }
    const fileId = this.record?.file?.id;
    this.root.querySelectorAll('[data-action]').forEach((button) => {
      button.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        const action = button.dataset.action;
        if (action === 'accept') {
          this.mod.fileshare.prepareToReceive(fileId);
        } else if (action === 'reject' || action === 'cancel') {
          if (this.record?.file?.direction === 'in' && this.record.file.state !== 'progress') {
            this.mod.fileshare.rejectTransfer(fileId);
          } else {
            this.mod.fileshare.cancel(fileId);
          }
        } else if (action === 'retry') {
          this.mod.fileshare.retry(fileId);
        } else if (action === 'save') {
          this.mod.fileshare.saveDownload(this.session);
        }
      };
    });
  }

  onConnectionSuccess() {
    if (this.session) {
      this.session.connected = true;
    }
    const button = this.root?.querySelector('[data-action="accept"]');
    if (button) {
      button.disabled = false;
    }
    const status = this.root?.querySelector('.chat-fileshare-status');
    const state = this.record?.file?.state;
    if (status && state === 'pending') {
      status.textContent =
        this.record.file.direction === 'in' ? 'Accept this file?' : 'Waiting for acceptance';
    }
  }

  onConnectionFailure() {
    if (this.session) {
      this.session.connected = false;
    }
    const button = this.root?.querySelector('[data-action="accept"]');
    if (button && this.record?.file?.state === 'pending') {
      button.disabled = true;
    }
    const status = this.root?.querySelector('.chat-fileshare-status');
    if (status && this.record?.file?.state === 'pending') {
      status.textContent = 'Connecting…';
    }
  }

  onPeerAccept() {
    const status = this.root?.querySelector('.chat-fileshare-status');
    if (status) {
      status.textContent = 'Sending';
    }
  }

  onPeerReject() {
    const status = this.root?.querySelector('.chat-fileshare-status');
    if (status) {
      status.textContent = 'File was declined';
    }
  }

  onCancel() {
    const status = this.root?.querySelector('.chat-fileshare-status');
    if (status) {
      status.textContent = 'Transfer stopped';
    }
  }

  beginTransfer() {
    if (this.record?.file && this.record.file.state !== 'progress') {
      this.record.file.state = 'progress';
      this.render();
    }
  }

  renderStats(stats) {
    if (!this.root || !stats) {
      return;
    }
    const incoming = this.record?.file?.direction === 'in';
    if (!this.throttle) {
      const speed = this.root.querySelector('.chat-fileshare-speed');
      if (speed) {
        speed.textContent = stats.speed || '';
      } else if (stats.speed && this.root.querySelector('.chat-fileshare-copy')) {
        const node = document.createElement('div');
        node.className = 'chat-fileshare-speed';
        node.textContent = stats.speed;
        this.root.querySelector('.chat-fileshare-copy').appendChild(node);
      }
      this.throttle = true;
      setTimeout(() => {
        this.throttle = false;
      }, 500);
    }
    if (incoming) {
      this.setProgress(stats.percentage);
    }
  }

  updateRStats(percentage) {
    this.setProgress(percentage);
  }

  setProgress(percentage) {
    const value = Math.max(0, Math.min(100, Number(percentage) || 0));
    let bar = this.root?.querySelector('.chat-fileshare-progress > span');
    if (!bar && this.root?.querySelector('.chat-fileshare')) {
      const meter = document.createElement('div');
      meter.className = 'chat-fileshare-progress';
      meter.innerHTML = '<span></span>';
      this.root.querySelector('.chat-fileshare').prepend(meter);
      bar = meter.querySelector('span');
    }
    if (bar) {
      bar.style.width = `${value}%`;
    }
  }

  finishTransfer() {
    this.render();
  }

  updateFileData() {}

  onFile() {}

  remove() {}
}

module.exports = FileShareBox;
