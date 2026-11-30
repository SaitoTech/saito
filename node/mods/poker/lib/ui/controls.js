const ControlsTemplate = require('./controls.template');

class Controls {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.opts = null;
    this.raise_increment = 0;
    this.raising = false;
    this.submitting = false;
    this.dragging = false;
    this.suppressUntil = 0;
    this.guardRow = null;
  }

  render() {
    if (!this.mod.gameBrowserActive() && !this.mod.browser_active) {
      return;
    }

    if (!document.querySelector('.poker-controls')) {
      this.app.browser.addElementToSelector(ControlsTemplate(), '.poker-play');
    }
  }

  clear() {
    this.raising = false;
    this.submitting = false;
    this.dragging = false;
    this.disarmClickGuard();
    let host = document.getElementById('poker-controls');
    let row = document.getElementById('poker-control-row');
    if (row) {
      row.innerHTML = '';
      row.classList.remove('is-raise-mode', 'is-locked');
    }
    if (host) {
      host.classList.remove('is-active');
    }
    let main = document.getElementById('poker-main');
    if (main) {
      main.classList.remove('is-your-move');
    }
    if (this.mod?.result) {
      this.mod.result.clearAcknowledge();
      this.mod.result.hide();
    }
  }

  showPrimary(opts) {
    this.render();
    this.opts = opts;
    this.raising = false;
    this.submitting = false;
    this.dragging = false;
    this.disarmClickGuard();
    let host = document.getElementById('poker-controls');
    let row = document.getElementById('poker-control-row');
    if (!row || !host) {
      return;
    }

    row.classList.remove('is-raise-mode', 'is-locked');
    row.innerHTML = '';
    if (this.mod?.result) {
      this.mod.result.clearAcknowledge();
    }

    this.foldEl = this.addArtifact(row, {
      action: 'fold',
      title: 'Fold',
      icon: '/poker/img/actions/fold.svg',
      onClick: () => this.fold()
    });

    this.centerEl = document.createElement('div');
    this.centerEl.className = 'poker-artifact';
    this.centerEl.dataset.role = 'center';
    row.appendChild(this.centerEl);
    this.paintPrimaryCenter();

    this.raiseEl = null;
    if (opts.can_raise) {
      this.raiseEl = this.addArtifact(row, {
        action: 'raise',
        title: 'Raise',
        icon: '/poker/img/actions/raise.svg',
        onClick: () => this.showRaise()
      });
    }

    host.classList.remove('is-active');
    let main = document.getElementById('poker-main');
    if (main) {
      main.classList.add('is-your-move');
    }
    requestAnimationFrame(() => {
      host.classList.add('is-active');
    });
  }

  addArtifact(row, spec) {
    let btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'poker-artifact';
    this.paintArtifact(btn, spec);
    row.appendChild(btn);
    return btn;
  }

  paintArtifact(btn, spec) {
    btn.dataset.action = spec.action;
    btn.disabled = false;
    btn.innerHTML = `<img class="poker-artifact-icon" src="${spec.icon}" alt="">
      <span class="poker-artifact-copy">
        <span class="poker-artifact-title">${spec.title}</span>
        ${spec.detail ? `<span class="poker-artifact-detail">${spec.detail}</span>` : ''}
      </span>`;
    btn.onclick = (event) => {
      event.preventDefault();
      spec.onClick();
    };
  }

  paintLabel(btn, action, title, onClick) {
    btn.dataset.action = action;
    btn.disabled = false;
    btn.innerHTML = `<span class="poker-artifact-copy"><span class="poker-artifact-title">${title}</span></span>`;
    btn.onclick = (event) => {
      event.preventDefault();
      onClick();
    };
  }

  paintPrimaryCenter() {
    let opts = this.opts;
    let el = this.centerEl;
    if (!opts || !el) {
      return;
    }
    let spec =
      opts.match_required > 0
        ? {
            action: 'call',
            title: 'Call',
            detail: this.mod.formatWager(opts.match_required, true),
            icon: '/poker/img/actions/call.svg',
            onClick: () => this.call()
          }
        : {
            action: 'check',
            title: 'Check',
            icon: '/poker/img/actions/call.svg',
            onClick: () => this.check()
          };
    el.dataset.action = spec.action;
    el.dataset.role = 'center';
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    el.innerHTML = `<img class="poker-artifact-icon" src="${spec.icon}" alt="">
      <span class="poker-artifact-copy">
        <span class="poker-artifact-title">${spec.title}</span>
        ${spec.detail ? `<span class="poker-artifact-detail">${spec.detail}</span>` : ''}
      </span>`;
    el.onclick = () => spec.onClick();
    el.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        spec.onClick();
      }
    };
  }

  showRaise() {
    let opts = this.opts;
    let row = document.getElementById('poker-control-row');
    if (!opts || !opts.can_raise || !row || !this.foldEl || !this.centerEl || !this.raiseEl) {
      return;
    }
    if (this.raising || this.submitting) {
      return;
    }

    let bounds = this.raiseBounds();
    if (bounds.max < 1) {
      return;
    }
    this.raise_increment = bounds.min;
    this.raising = true;
    this.armClickGuard(row);

    this.paintLabel(this.foldEl, 'cancel', 'Cancel', () => this.cancelRaise());
    this.paintLabel(this.raiseEl, 'submit', 'Submit', () => this.commitRaise());
    this.paintRaiseCenter();
    this.renderRaiseValue();
    row.classList.add('is-raise-mode');
  }

  armClickGuard(row) {
    this.disarmClickGuard();
    if (!row) {
      return;
    }
    // Covers a slow double-click whose second hit lands on Submit or All-In
    // after the buttons move.
    this.suppressUntil = Date.now() + 600;
    this.onGuardPointerDown = (event) => {
      if (Date.now() >= this.suppressUntil) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    this.onGuardClick = (event) => {
      if (Date.now() < this.suppressUntil || event.detail > 1) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    this.guardRow = row;
    row.addEventListener('pointerdown', this.onGuardPointerDown, true);
    row.addEventListener('click', this.onGuardClick, true);
  }

  disarmClickGuard() {
    this.suppressUntil = 0;
    if (!this.guardRow) {
      return;
    }
    this.guardRow.removeEventListener('pointerdown', this.onGuardPointerDown, true);
    this.guardRow.removeEventListener('click', this.onGuardClick, true);
    this.guardRow = null;
  }

  paintRaiseCenter() {
    let el = this.centerEl;
    el.dataset.action = 'raise-controls';
    el.setAttribute('role', 'group');
    el.tabIndex = -1;
    el.onclick = null;
    el.onkeydown = null;
    el.innerHTML = `<button type="button" class="poker-allin" id="poker-allin">All-in</button>
      <div class="poker-raise-kicker">Raise to</div>
      <div class="poker-raise-readout">
        <button type="button" class="poker-raise-step" id="poker-raise-down" aria-label="Decrease raise">‹</button>
        <div class="poker-raise-amount" id="poker-raise-amount"></div>
        <button type="button" class="poker-raise-step" id="poker-raise-up" aria-label="Increase raise">›</button>
      </div>
      <div class="poker-raise-slider" id="poker-raise-slider">
        <div class="poker-raise-slider-track" id="poker-raise-track" role="slider" tabindex="0" aria-label="Raise amount">
          <div class="poker-raise-slider-fill" id="poker-raise-fill"></div>
          <div class="poker-raise-slider-thumb" id="poker-raise-thumb"></div>
        </div>
      </div>`;

    let down = document.getElementById('poker-raise-down');
    let up = document.getElementById('poker-raise-up');
    let allin = document.getElementById('poker-allin');
    if (down) {
      down.onclick = (event) => {
        event.preventDefault();
        this.stepRaise(-1);
      };
    }
    if (up) {
      up.onclick = (event) => {
        event.preventDefault();
        this.stepRaise(1);
      };
    }
    if (allin) {
      allin.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.detail > 1) {
          return;
        }
        this.allIn();
      };
    }
    this.bindSlider();
  }

  bindSlider() {
    let track = document.getElementById('poker-raise-track');
    if (!track) {
      return;
    }
    track.onpointerdown = (event) => {
      if (this.submitting || this.actionSuppressed()) {
        return;
      }
      this.dragging = true;
      if (track.setPointerCapture) {
        try {
          track.setPointerCapture(event.pointerId);
        } catch (err) {}
      }
      this.applySliderPointer(event, track);
    };
    track.onpointermove = (event) => {
      if (!this.dragging || this.submitting) {
        return;
      }
      this.applySliderPointer(event, track);
    };
    let endDrag = () => {
      this.dragging = false;
    };
    track.onpointerup = endDrag;
    track.onpointercancel = endDrag;
    track.onlostpointercapture = endDrag;
    track.onkeydown = (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
        event.preventDefault();
        this.stepRaise(-1);
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
        event.preventDefault();
        this.stepRaise(1);
      }
    };
  }

  sliderInset(track) {
    let thumb = document.getElementById('poker-raise-thumb');
    let thumbWidth = thumb ? thumb.getBoundingClientRect().width : 0;
    if (!(thumbWidth > 0)) {
      let font = parseFloat(getComputedStyle(document.documentElement).fontSize);
      thumbWidth = (Number.isFinite(font) ? font : 16) * 3.4;
    }
    let width = track.getBoundingClientRect().width;
    let inset = thumbWidth / 2;
    if (!(width > 0)) {
      return { width: 0, inset: 0 };
    }
    if (inset * 2 >= width) {
      inset = width / 2;
    }
    return { width, inset };
  }

  applySliderPointer(event, track) {
    let bounds = this.raiseBounds();
    let geom = this.sliderInset(track);
    if (geom.width <= 0) {
      this.setRaiseIncrement(bounds.min);
      return;
    }
    let x = event.clientX - track.getBoundingClientRect().left;
    if (x <= geom.inset) {
      this.setRaiseIncrement(bounds.min);
      return;
    }
    if (x >= geom.width - geom.inset) {
      this.setRaiseIncrement(bounds.max);
      return;
    }
    let ratio = (x - geom.inset) / (geom.width - geom.inset * 2);
    this.setRaiseIncrement(bounds.min + ratio * (bounds.max - bounds.min));
  }

  cancelRaise() {
    if (this.submitting || !this.opts) {
      return;
    }
    this.raising = false;
    this.dragging = false;
    let row = document.getElementById('poker-control-row');
    if (row) {
      row.classList.remove('is-raise-mode');
      this.armClickGuard(row);
    }
    this.paintArtifact(this.foldEl, {
      action: 'fold',
      title: 'Fold',
      icon: '/poker/img/actions/fold.svg',
      onClick: () => this.fold()
    });
    this.paintPrimaryCenter();
    if (this.raiseEl && this.opts.can_raise) {
      this.paintArtifact(this.raiseEl, {
        action: 'raise',
        title: 'Raise',
        icon: '/poker/img/actions/raise.svg',
        onClick: () => this.showRaise()
      });
    }
  }

  raiseBounds() {
    let max = Math.round(Number(this.opts.max_raise));
    let min = Math.round(Number(this.opts.last_raise));
    if (!Number.isFinite(max) || max < 0) {
      max = 0;
    }
    if (!Number.isFinite(min) || min < 0) {
      min = 0;
    }
    if (min > max) {
      min = max;
    }
    return { min, max };
  }

  committedAmount() {
    return Math.round(this.raise_increment + (Number(this.opts.match_required) || 0));
  }

  setRaiseIncrement(value) {
    let bounds = this.raiseBounds();
    let amt = Math.round(Number(value));
    if (!Number.isFinite(amt)) {
      amt = bounds.min;
    }
    if (amt < bounds.min) {
      amt = bounds.min;
    }
    if (amt > bounds.max) {
      amt = bounds.max;
    }
    this.raise_increment = amt;
    this.renderRaiseValue();
  }

  actionSuppressed() {
    return Date.now() < (this.suppressUntil || 0);
  }

  stepRaise(delta) {
    if (this.submitting || !this.raising || this.actionSuppressed()) {
      return;
    }
    this.setRaiseIncrement(this.raise_increment + delta);
  }

  renderRaiseValue() {
    if (!this.opts) {
      return;
    }
    let bounds = this.raiseBounds();
    let total = this.committedAmount();
    let amount = document.getElementById('poker-raise-amount');
    if (amount) {
      amount.innerHTML = this.mod.formatWager(total, true);
    }
    let ratio = 0;
    if (bounds.max > bounds.min) {
      ratio = (this.raise_increment - bounds.min) / (bounds.max - bounds.min);
    }
    let track = document.getElementById('poker-raise-track');
    if (track) {
      track.style.setProperty('--raise-ratio', String(ratio));
      track.setAttribute('aria-valuemin', String(bounds.min + (Number(this.opts.match_required) || 0)));
      track.setAttribute('aria-valuemax', String(bounds.max + (Number(this.opts.match_required) || 0)));
      track.setAttribute('aria-valuenow', String(total));
    }
    let down = document.getElementById('poker-raise-down');
    let up = document.getElementById('poker-raise-up');
    if (down) {
      down.disabled = this.raise_increment <= bounds.min;
    }
    if (up) {
      up.disabled = this.raise_increment >= bounds.max;
    }
  }

  allIn() {
    if (this.submitting || !this.opts || !this.raising || this.actionSuppressed()) {
      return;
    }
    this.setRaiseIncrement(this.raiseBounds().max);
    this.commitRaise();
  }

  commitRaise() {
    if (this.submitting || !this.opts || !this.raising || this.actionSuppressed()) {
      return;
    }
    let bounds = this.raiseBounds();
    if (bounds.max < 1 || this.raise_increment < bounds.min || this.raise_increment > bounds.max) {
      return;
    }
    let total = this.committedAmount();
    this.submitting = true;
    this.dragging = false;
    this.lockTray();
    this.raise(total);
  }

  lockTray() {
    let row = document.getElementById('poker-control-row');
    if (!row) {
      return;
    }
    row.classList.add('is-locked');
    row.querySelectorAll('button').forEach((btn) => {
      btn.disabled = true;
    });
  }

  async fold() {
    if (this.submitting || this.actionSuppressed()) {
      return;
    }
    this.submitting = true;
    this.lockTray();
    if (this.opts && !this.opts.match_required) {
      let c = await sconfirm('Are you sure you want to fold?');
      if (!c) {
        this.showPrimary(this.opts);
        return;
      }
    }
    this.mod.addMove(`fold\t${this.mod.game.player}`);
    this.mod.endTurn();
  }

  check() {
    if (this.submitting || this.actionSuppressed()) {
      return;
    }
    this.submitting = true;
    this.lockTray();
    this.mod.addMove(`check\t${this.mod.game.player}`);
    this.mod.endTurn();
  }

  call() {
    if (this.submitting || this.actionSuppressed()) {
      return;
    }
    this.submitting = true;
    this.lockTray();
    this.mod.addMove(`call\t${this.mod.game.player}`);
    this.mod.endTurn();
  }

  raise(total) {
    this.mod.addMove(`raise\t${this.mod.game.player}\t${total}`);
    this.mod.endTurn();
  }
}

module.exports = Controls;
