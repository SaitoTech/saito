const ContextTemplate = require('./context.template');
const jsonTree = require('json-tree-viewer');

class Context {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.attached = false;
    this.pane = 'context';
    this.asking = false;
    this.remote = null;
    this.notice = '';
  }

  // The game replaces document.body. The inspector stays on the document
  // element, above the game layers and below Saito alerts.
  render() {
    let host = document.getElementById('gamebot-inspector-root');
    const created = !host;
    if (!host) {
      host = document.createElement('div');
      host.id = 'gamebot-inspector-root';
      host.innerHTML = ContextTemplate();
    }
    document.documentElement.appendChild(host);
    host.style.position = 'fixed';
    host.style.inset = '0';
    host.style.zIndex = '100000000';
    host.style.pointerEvents = 'none';
    if (created) {
      this.attachEvents();
    }
    this.update();
    this.mod.refreshInferencePeer?.();
    return created;
  }

  attachEvents() {
    if (this.attached) {
      return;
    }
    this.attached = true;
    const toggle = () => {
      const host = document.getElementById('gamebot-inspector-root');
      const open = host ? host.classList.toggle('gamebot-inspector-open') : false;
      if (open) {
        this.mod.refreshInferencePeer?.();
      }
      const tab = document.querySelector('.gamebot-inspector-tab');
      const panel = document.getElementById('gamebot-inspector');
      if (tab) {
        tab.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
      if (panel) {
        panel.setAttribute('aria-hidden', open ? 'false' : 'true');
      }
    };
    const tab = document.querySelector('.gamebot-inspector-tab');
    if (tab) {
      tab.onclick = toggle;
    }
    const views = document.querySelectorAll('.gamebot-view');
    views.forEach((button) => {
      button.onclick = () => {
        this.pane = button.getAttribute('data-view') === 'response' ? 'response' : 'context';
        this.update();
      };
    });
    const submit = document.querySelector('.gamebot-review-submit');
    if (submit) {
      submit.onclick = async () => {
        if (submit.disabled) {
          return;
        }
        const note = document.querySelector('.gamebot-review-result');
        submit.disabled = true;
        try {
          await this.mod.ai.approveReview(this.gameId());
          this.update();
          if (note) {
            note.textContent = '';
          }
        } catch (err) {
          this.update();
          const message = err.message || 'The response was not submitted';
          if (note) {
            note.textContent = message;
          }
          const result = document.querySelector('.gamebot-click-result');
          if (result && !this.pendingReview()) {
            result.textContent = message;
          }
        }
      };
    }
    const infer = document.querySelector('.gamebot-inspector-infer');
    if (infer) {
      infer.onclick = () => {
        this.requestInference();
      };
    }
    const copy = document.querySelector('.gamebot-inspector-copy');
    if (copy) {
      copy.onclick = async () => {
        const review = this.pendingReview();
        const text = review
          ? this.pane === 'response'
            ? review.responseText
            : review.contextText
          : this.visibleRemote()
            ? this.remote.text
            : JSON.stringify(this.mod.manager.view?.context ?? null, null, 2);
        const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
        if (!clipboard?.writeText) {
          return;
        }
        await clipboard.writeText(text);
        copy.classList.add('gamebot-copied');
        copy.setAttribute('aria-label', 'Copied');
        clearTimeout(this.copy_timer);
        this.copy_timer = setTimeout(() => {
          copy.classList.remove('gamebot-copied');
          copy.setAttribute('aria-label', 'Copy');
        }, 1200);
      };
    }
    this.mod.manager.on_context = () => {
      this.update();
    };
    const click = document.querySelector('.gamebot-click');
    if (click) {
      click.onsubmit = async (event) => {
        event.preventDefault();
        const field = click.querySelector('[name="identifier"]');
        const result = click.querySelector('.gamebot-click-result');
        const identifier = String(field?.value || '').trim();
        this.notice = '';
        try {
          await this.mod.manager.handleResponse(this.gameId(), identifier);
          if (field) {
            field.value = '';
          }
          if (result) {
            const move = this.mod.manager?.last_move || identifier || '';
            result.textContent = move ? 'last move: ' + move : 'last move:';
          }
        } catch (err) {
          if (result) {
            result.textContent = err.message || 'That item could not be clicked';
          }
        }
      };
    }
  }

  gameId() {
    const raw = String(window.location.hash || '').replace(/^#/, '');
    return new URLSearchParams(raw).get('gid') || this.mod.manager.view?.game_id || '';
  }

  syncInfer() {
    const button = document.querySelector('.gamebot-inspector-infer');
    if (!button) {
      return;
    }
    button.hidden = !this.mod.inference_peer;
    button.disabled = this.asking === true;
    button.textContent = this.asking ? '…' : 'Ask';
    button.setAttribute('aria-label', this.asking ? 'Waiting for inference' : 'Request inference');
  }

  visibleRemote(context) {
    if (!this.remote) {
      return null;
    }
    const current = context === undefined ? this.mod.manager.view?.context : context;
    if (!current || current.timestamp !== this.remote.timestamp || JSON.stringify(current) !== this.remote.hash) {
      this.remote = null;
      return null;
    }
    return this.remote;
  }

  async requestInference() {
    if (this.asking || !this.mod.inference_peer) {
      return;
    }
    const context = this.mod.manager.view?.context;
    if (!context || typeof context !== 'object' || Array.isArray(context)) {
      this.notice = 'There is no context to send';
      this.update();
      return;
    }
    const stamp = context.timestamp;
    const hash = JSON.stringify(context);
    const peer = this.mod.inference_peer;
    this.asking = true;
    this.notice = '';
    this.remote = null;
    this.syncInfer();
    let response = null;
    try {
      response = await this.mod.requestInference(peer, context);
    } catch (err) {
      response = { err: err?.message || 'The inference request failed' };
    }
    this.asking = false;
    const current = this.mod.manager.view?.context;
    if (!current || current.timestamp !== stamp || JSON.stringify(current) !== hash) {
      this.notice = 'The game position has changed.';
      this.update();
      return;
    }
    if (!response || response.err || typeof response.text !== 'string' || !response.text.trim()) {
      this.notice = response?.err || 'The inference request failed';
      this.update();
      return;
    }
    const raw = response.text.trim();
    const formatted = typeof this.mod.ai?.formatForReview === 'function' ? this.mod.ai.formatForReview(raw) : raw;
    this.remote = { timestamp: stamp, hash, text: formatted };
    const field = document.querySelector('.gamebot-click [name="identifier"]');
    if (field) {
      field.value = raw;
    }
    this.update();
  }

  pendingReview() {
    const slot = this.mod.ai?.slots?.[this.gameId()];
    if (!slot || slot.phase !== 'review' || !slot.review) {
      return null;
    }
    const current = this.mod.manager?.games?.[this.gameId()]?.last_queue_stable ?? 0;
    return {
      contextText: slot.review.contextText,
      responseText: slot.review.responseText,
      problem: slot.timestamp !== current ? 'The game position has changed.' : slot.review.problem || '',
      submitting: slot.submitting === true
    };
  }

  showReview() {
    this.pane = 'response';
    if (!document.getElementById('gamebot-inspector-root')) {
      this.render();
    }
    this.setOpen(true);
    this.update();
  }

  setOpen(open) {
    const host = document.getElementById('gamebot-inspector-root');
    const tab = document.querySelector('.gamebot-inspector-tab');
    const panel = document.getElementById('gamebot-inspector');
    if (host) {
      host.classList.toggle('gamebot-inspector-open', open);
    }
    if (tab) {
      tab.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (panel) {
      panel.setAttribute('aria-hidden', open ? 'false' : 'true');
    }
  }

  renderReview(review) {
    const views = document.querySelector('.gamebot-inspector-views');
    const text = document.querySelector('.gamebot-review-text');
    const tree = document.querySelector('.gamebot-tree');
    const form = document.querySelector('.gamebot-click');
    const actions = document.querySelector('.gamebot-review-actions');
    const submit = document.querySelector('.gamebot-review-submit');
    const note = document.querySelector('.gamebot-review-result');
    if (views) {
      views.hidden = !review;
    }
    document.querySelectorAll('.gamebot-view').forEach((button) => {
      button.classList.toggle('is-active', button.getAttribute('data-view') === this.pane);
    });
    if (text) {
      text.hidden = !review;
      text.textContent = review ? (this.pane === 'response' ? review.responseText : review.contextText) : '';
    }
    if (tree) {
      tree.hidden = !!review;
    }
    if (form) {
      form.hidden = !!review;
    }
    if (actions) {
      actions.hidden = !review;
    }
    if (submit) {
      submit.disabled = !review || review.submitting || !!review.problem;
    }
    if (note && review) {
      if (!note.textContent || review.problem) {
        note.textContent = review.problem || '';
      }
    }
    if (note && !review) {
      note.textContent = '';
    }
  }

  update(context) {
    const view = this.mod.manager.view;
    if (typeof document === 'undefined' || !document.querySelector) {
      return;
    }
    const host = document.querySelector('.gamebot-tree');
    const tab = document.querySelector('.gamebot-inspector-tab');
    const review = this.pendingReview();
    this.syncInfer();
    this.renderReview(review);
    if (context === undefined) {
      if (!view) {
        if (tab) {
          tab.classList.remove('gamebot-needs-move');
        }
        return;
      }
      if (view.context_error) {
        if (tab) {
          tab.classList.remove('gamebot-needs-move');
        }
        this.remote = null;
        if (host) {
          host.classList.remove('gamebot-remote-response');
          host.innerHTML = '';
          host.textContent = view.context_error;
        }
        return;
      }
      context = view.context;
    }

    // Yellow with black text when a menu is waiting for a choice. Black with
    // yellow text while the AI is halted and another move has to arrive first.
    if (tab) {
      const menu = context?.menu;
      const waiting = Array.isArray(menu) && menu.length > 0;
      tab.classList.toggle('gamebot-needs-move', waiting || !!review);
      tab.textContent = review ? 'Review' : 'Context';
    }
    const result = document.querySelector('.gamebot-click-result');
    if (result) {
      if (this.notice) {
        result.textContent = this.notice;
      } else {
        const move = this.mod.manager?.last_move || '';
        result.textContent = move ? 'last move: ' + move : 'last move:';
      }
    }
    if (!host) {
      return;
    }
    const remote = this.visibleRemote(context);
    if (remote) {
      host.innerHTML = '';
      host.textContent = remote.text;
      host.classList.add('gamebot-remote-response');
      return;
    }
    host.classList.remove('gamebot-remote-response');
    host.innerHTML = '';
    if (!context) {
      return;
    }
    try {
      jsonTree.create(context, host);
    } catch (err) {
      host.textContent = err.message || 'The context could not be displayed';
    }
  }
}

module.exports = Context;
