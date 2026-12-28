class AI {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.slots = {};
  }

  async requestResponse(context) {
    const game_id = this.mod.manager?.view?.game_id || context?.game?.id || '';
    const hash = this.app.crypto.hash(JSON.stringify(context));
    const slot = this.slots[game_id];
    if (slot && slot.phase === 'review' && slot.timestamp === context?.timestamp) {
      return;
    }
    if (slot && slot.phase === 'executing' && slot.timestamp === context?.timestamp) {
      return;
    }
    if (slot && slot.hash === hash && slot.response != null) {
      return slot.response;
    }
    if (slot && slot.hash === hash && slot.pending) {
      return;
    }
    const submitted = JSON.stringify(context);
    this.slots[game_id] = {
      hash,
      timestamp: context?.timestamp,
      response: null,
      pending: true,
      phase: 'running',
      submitted,
      context,
      review: null,
      submitting: false
    };
    this.context = context;
    if (typeof this.mod.game_screen?.context?.update === 'function') {
      this.mod.game_screen.context.update(context);
    }
    const provider = this.mod.provider;
    if (provider && typeof provider.submit === 'function') {
      provider
        .submit(context)
        .then((text) => this.deliverInference(game_id, context, text))
        .catch((err) => this.failInference(game_id, context, err));
    }
    return context;
  }

  // A review holds the provider result until the operator approves it.
  // Execution itself stays in receiveResponse.
  reviewEnabled() {
    if (!this.mod.provider || typeof this.mod.provider.submit !== 'function') {
      return false;
    }
    const options = typeof this.mod.gamebotOptions === 'function' ? this.mod.gamebotOptions() : null;
    return !options || options.review !== false;
  }

  async deliverInference(game_id, context, text) {
    const hash = this.app.crypto.hash(JSON.stringify(context));
    const slot = this.slots[game_id];
    if (!slot || slot.hash !== hash || slot.phase !== 'running') {
      return null;
    }
    if (this.reviewEnabled()) {
      let body = null;
      let problem = '';
      try {
        body = this.inferenceBody(context, text);
      } catch (err) {
        problem = err?.message || 'The inference response could not be read';
      }
      slot.phase = 'review';
      slot.pending = true;
      slot.review = {
        contextText: this.formatForReview(slot.submitted),
        responseText: this.formatForReview(text),
        body,
        problem
      };
      this.showReview();
      return null;
    }
    let body;
    try {
      body = this.inferenceBody(context, text);
    } catch (err) {
      return this.failInference(game_id, context, err);
    }
    return this.executeInference(game_id, context, body);
  }

  async approveReview(game_id) {
    const slot = this.slots[game_id];
    if (!slot || slot.phase !== 'review' || !slot.review || slot.submitting) {
      return null;
    }
    const current = this.mod.manager?.games?.[game_id]?.last_queue_stable ?? 0;
    if (slot.timestamp !== current) {
      slot.phase = 'idle';
      slot.pending = false;
      slot.review = null;
      this.refreshReview();
      throw new Error('The game position has changed.');
    }
    if (!slot.review.body) {
      throw new Error(slot.review.problem || 'The inference response could not be read');
    }
    if (slot.review.body.timestamp !== current) {
      slot.phase = 'idle';
      slot.pending = false;
      slot.review = null;
      this.refreshReview();
      throw new Error('The game position has changed.');
    }
    slot.submitting = true;
    this.refreshReview();
    try {
      return await this.executeInference(game_id, slot.context, slot.review.body);
    } finally {
      if (this.slots[game_id] === slot) {
        slot.submitting = false;
      }
      this.refreshReview();
    }
  }

  async executeInference(game_id, context, body) {
    const hash = this.app.crypto.hash(JSON.stringify(context));
    const slot = this.slots[game_id];
    const reviewed = slot?.phase === 'review';
    if (reviewed && this.slots[game_id] === slot) {
      slot.review = null;
      slot.phase = 'executing';
    }
    this.refreshReview();
    let result = null;
    try {
      result = await this.receiveResponse(game_id, body);
    } catch (err) {
      if (this.slots[game_id] === slot && slot.pending) {
        slot.pending = false;
        slot.response = null;
      }
      result = null;
    }
    if (this.slots[game_id] === slot) {
      slot.phase = slot.response != null ? 'done' : 'idle';
      slot.review = null;
    }
    this.refreshReview();
    if (result == null && this.slots[game_id]?.hash === hash && !this.slots[game_id]?.pending) {
      await this.mod.manager?.examineGameState?.(game_id, context?.timestamp);
      return null;
    }
    if (
      reviewed &&
      result != null &&
      (this.mod.manager?.games?.[game_id]?.last_queue_stable ?? 0) === context?.timestamp
    ) {
      await this.mod.manager?.examineGameState?.(game_id, context?.timestamp);
    }
    return result;
  }

  showReview() {
    const ui = this.mod.game_screen?.context;
    if (typeof ui?.showReview === 'function') {
      ui.showReview();
      return;
    }
    this.refreshReview();
  }

  refreshReview() {
    const ui = this.mod.game_screen?.context;
    if (typeof ui?.update === 'function') {
      ui.update();
    }
  }

  formatForReview(text) {
    const raw = String(text ?? '');
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch (err) {
      return raw;
    }
  }

  async failInference(game_id, context, err) {
    const hash = this.app.crypto.hash(JSON.stringify(context));
    const slot = this.slots[game_id];
    if (!slot || slot.hash !== hash) {
      return;
    }
    console.error(err);
    slot.pending = false;
    slot.phase = 'idle';
    slot.response = null;
    slot.review = null;
    const record = this.mod.manager?.returnGame?.(game_id);
    if (record && record.answered === hash) {
      record.answered = '';
    }
    if (this.context) {
      this.context.instructions = err?.message || 'The inference request failed.';
    }
    this.refreshReview();
    await this.mod.manager?.examineGameState?.(game_id, context?.timestamp);
  }

  inferenceBody(context, text) {
    const raw = String(text ?? '').trim();
    if (!raw) {
      throw new Error('The inference response was empty');
    }
    const timestamp = context?.timestamp;
    const game_id = this.mod.manager?.view?.game_id || context?.game?.id || '';
    if (raw.startsWith('{') || raw.startsWith('[')) {
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        throw new Error('The inference response is not valid JSON');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('The inference response is not valid JSON');
      }
      if (timestamp != null) {
        parsed.timestamp = timestamp;
      }
      if (game_id) {
        parsed.game_id = game_id;
      }
      return parsed;
    }
    return { identifier: raw, timestamp, game_id };
  }

  async receiveResponse(game_id, response) {
    const slot = this.slots[game_id];
    if (response == null) {
      if (slot && slot.pending) {
        slot.pending = false;
        slot.response = null;
      }
      return null;
    }
    const timestamp = response?.timestamp;
    const current = this.mod.manager?.games?.[game_id]?.last_queue_stable ?? 0;
    if (timestamp !== current) {
      return null;
    }
    if (slot && slot.response != null) {
      return slot.response;
    }
    const record = this.mod.manager?.returnGame?.(game_id);
    if (slot && record && record.answered === slot.hash) {
      return null;
    }
    if (record && slot?.hash) {
      record.answered = slot.hash;
    }
    let result = null;
    let failure = null;
    try {
      result = await this.mod.manager.handleResponse(game_id, response);
    } catch (err) {
      failure = err;
    }
    if (failure || result == null) {
      if (slot && this.slots[game_id] === slot) {
        slot.pending = false;
        slot.response = null;
      }
      if (record && slot?.hash && record.answered === slot.hash) {
        record.answered = '';
      }
      if (failure) {
        throw failure;
      }
      return null;
    }
    if (slot && this.slots[game_id] === slot) {
      slot.response = response;
      slot.pending = false;
    }
    return result;
  }
}

module.exports = AI;
