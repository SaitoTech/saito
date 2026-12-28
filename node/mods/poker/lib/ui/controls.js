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

  paintLabel(btn, action, title, icon, onClick) {
    this.paintArtifact(btn, { action, title, icon, onClick });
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
    this.raise_increment = this.hasLegalRaise() ? bounds.min : bounds.max;
    this.raising = true;
    this.armClickGuard(row);

    this.paintLabel(this.foldEl, 'cancel', 'Cancel', '/poker/img/actions/cancel.svg', () => this.cancelRaise());
    this.paintLabel(this.raiseEl, 'submit', 'Submit', '/poker/img/actions/submit.svg', () => this.commitRaise());
    this.paintRaiseCenter();
    this.renderRaiseValue();
    row.classList.add('is-raise-mode');
  }

  armClickGuard(row) {
    this.disarmClickGuard();
    if (!row) {
      return;
    }
    // Ignore only browser-reported double-clicks after the card transition.
    // Blocking pointerdown or the first click also disables the raise controls.
    this.suppressUntil = 0;
    this.onGuardClick = (event) => {
      if (
        event.target.closest(
          '.poker-raise-step, .poker-raise-slider-track, .poker-quick-bet, .poker-allin'
        )
      ) {
        return;
      }
      if (event.detail > 1) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    this.guardRow = row;
    row.addEventListener('click', this.onGuardClick, true);
  }

  disarmClickGuard() {
    this.suppressUntil = 0;
    if (!this.guardRow) {
      return;
    }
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
    el.innerHTML = `<div class="poker-quick-bets" role="group" aria-label="Quick bet actions">
        <button type="button" class="poker-quick-bet" id="poker-half-pot">Half Pot</button>
        <button type="button" class="poker-quick-bet" id="poker-full-pot">Full Pot</button>
        <button type="button" class="poker-quick-bet poker-allin" id="poker-allin">All-In</button>
      </div>
      <div class="poker-raise-readout">
        <button type="button" class="poker-raise-step" id="poker-raise-down" aria-label="Decrease raise"><span class="poker-raise-arrow poker-raise-arrow-left"></span></button>
        <div class="poker-raise-amount" id="poker-raise-amount"></div>
        <button type="button" class="poker-raise-step" id="poker-raise-up" aria-label="Increase raise"><span class="poker-raise-arrow poker-raise-arrow-right"></span></button>
      </div>
      <div class="poker-raise-slider" id="poker-raise-slider">
        <div class="poker-raise-slider-track" id="poker-raise-track" role="slider" tabindex="0" aria-label="Raise amount">
          <div class="poker-raise-slider-fill" id="poker-raise-fill"></div>
        </div>
      </div>`;

    let down = document.getElementById('poker-raise-down');
    let up = document.getElementById('poker-raise-up');
    let halfPot = document.getElementById('poker-half-pot');
    let fullPot = document.getElementById('poker-full-pot');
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
    if (halfPot) {
      halfPot.onclick = (event) => {
        event.preventDefault();
        this.quickBet(0.5);
      };
    }
    if (fullPot) {
      fullPot.onclick = (event) => {
        event.preventDefault();
        this.quickBet(1);
      };
    }
    if (allin) {
      allin.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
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
      if (this.submitting || !this.hasLegalRaise() || this.actionSuppressed()) {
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
    let width = track.getBoundingClientRect().width;
    if (!(width > 0)) {
      return { width: 0 };
    }
    return { width };
  }

  applySliderPointer(event, track) {
    if (!this.hasLegalRaise()) {
      return;
    }
    let bounds = this.raiseBounds();
    let geom = this.sliderInset(track);
    if (geom.width <= 0) {
      this.setRaiseIncrement(bounds.min);
      return;
    }
    let x = event.clientX - track.getBoundingClientRect().left;
    let ratio = Math.max(0, Math.min(1, x / geom.width));
    let positions = Math.floor(bounds.max / bounds.min);
    let position = Math.round(ratio * (positions - 1));
    this.setRaiseIncrement(bounds.min + position * bounds.min);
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
    if (min < 1) {
      min = 1;
    }
    return { min, max };
  }

  legalRaiseMaximum() {
    let bounds = this.raiseBounds();
    return Math.floor(bounds.max / bounds.min) * bounds.min;
  }

  hasLegalRaise() {
    let bounds = this.raiseBounds();
    return bounds.max >= bounds.min;
  }

  committedAmount() {
    return Math.round(this.raise_increment + (Number(this.opts.match_required) || 0));
  }

  setRaiseIncrement(value, allowAllIn = false) {
    let bounds = this.raiseBounds();
    let amt = Math.round(Number(value));
    if (!Number.isFinite(amt)) {
      amt = bounds.min;
    }
    if (allowAllIn && amt === bounds.max) {
      this.raise_increment = amt;
      this.renderRaiseValue();
      return;
    }
    if (!this.hasLegalRaise()) {
      return;
    }
    let legalMax = this.legalRaiseMaximum();
    amt = Math.round(amt / bounds.min) * bounds.min;
    amt = Math.max(bounds.min, Math.min(legalMax, amt));
    this.raise_increment = amt;
    this.renderRaiseValue();
  }

  actionSuppressed() {
    return Date.now() < (this.suppressUntil || 0);
  }

  stepRaise(delta) {
    if (this.submitting || !this.raising || !this.hasLegalRaise() || this.actionSuppressed()) {
      return;
    }
    let step = this.raiseBounds().min;
    this.setRaiseIncrement(this.raise_increment + delta * step);
  }

  renderRaiseValue() {
    if (!this.opts) {
      return;
    }
    let bounds = this.raiseBounds();
    let total = this.committedAmount();
    let amount = document.getElementById('poker-raise-amount');
    if (amount) {
      amount.innerHTML = this.mod.formatWager(total, false);
    }
    let hasLegalRaise = this.hasLegalRaise();
    let legalMax = this.legalRaiseMaximum();
    let ratio = 0;
    if (hasLegalRaise && legalMax > bounds.min) {
      ratio = Math.max(
        0,
        Math.min(1, (this.raise_increment - bounds.min) / (legalMax - bounds.min))
      );
    }
    let track = document.getElementById('poker-raise-track');
    if (track) {
      track.style.setProperty('--raise-ratio', String(ratio));
      track.setAttribute('aria-valuemin', String(bounds.min + (Number(this.opts.match_required) || 0)));
      track.setAttribute('aria-valuemax', String(legalMax + (Number(this.opts.match_required) || 0)));
      track.setAttribute('aria-valuenow', String(total));
      track.setAttribute('aria-disabled', String(!hasLegalRaise));
    }
    let down = document.getElementById('poker-raise-down');
    let up = document.getElementById('poker-raise-up');
    if (down) {
      down.disabled = !hasLegalRaise || this.raise_increment <= bounds.min;
    }
    if (up) {
      up.disabled = !hasLegalRaise || this.raise_increment >= legalMax;
    }
    if (this.raiseEl && this.raising) {
      this.raiseEl.disabled = !hasLegalRaise;
    }
    let halfPot = document.getElementById('poker-half-pot');
    let fullPot = document.getElementById('poker-full-pot');
    let allin = document.getElementById('poker-allin');
    if (halfPot) {
      let unavailable = this.quickBetIncrement(0.5) === null;
      halfPot.setAttribute('aria-disabled', String(unavailable));
      halfPot.classList.toggle('is-unavailable', unavailable);
    }
    if (fullPot) {
      let unavailable = this.quickBetIncrement(1) === null;
      fullPot.setAttribute('aria-disabled', String(unavailable));
      fullPot.classList.toggle('is-unavailable', unavailable);
    }
    if (allin) {
      allin.disabled = bounds.max < 1 || !this.opts.can_raise || !this.raising;
    }
  }

  allIn() {
    if (this.submitting || !this.opts || !this.raising || this.actionSuppressed()) {
      return;
    }
    this.setRaiseIncrement(this.raiseBounds().max, true);
    this.commitRaise(true);
  }

  quickBetIncrement(fraction) {
    if (
      !this.opts?.can_raise ||
      !this.raising ||
      this.submitting ||
      this.actionSuppressed()
    ) {
      return null;
    }

    let bounds = this.raiseBounds();
    if (!this.hasLegalRaise()) {
      return null;
    }

    let contributions = this.mod?.game?.state?.player_pot;
    let pot = Array.isArray(contributions)
      ? contributions.reduce((total, contribution) => total + (Number(contribution) || 0), 0)
      : 0;
    let potAfterCall = pot + (Number(this.opts.match_required) || 0);
    if (!(potAfterCall > 0)) {
      return null;
    }

    let requested = Math.floor(potAfterCall * fraction);
    let increment = Math.max(bounds.min, Math.min(bounds.max, requested));
    return increment % bounds.min === 0 ? increment : null;
  }

  quickBet(fraction) {
    let increment = this.quickBetIncrement(fraction);
    if (increment === null) {
      if (this.opts && this.raising && !this.submitting) {
        alert('All raises must be multiples of the previous raise.');
      }
      return;
    }
    this.setRaiseIncrement(increment);
    this.commitRaise();
  }

  commitRaise(allowAllIn = false) {
    if (this.submitting || !this.opts || !this.raising || this.actionSuppressed()) {
      return;
    }
    let bounds = this.raiseBounds();
    let isAllIn = allowAllIn && this.raise_increment === bounds.max;
    let isLegalMultiple =
      this.raise_increment >= bounds.min &&
      this.raise_increment <= this.legalRaiseMaximum() &&
      this.raise_increment % bounds.min === 0;
    if (bounds.max < 1 || (!isAllIn && !isLegalMultiple)) {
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
