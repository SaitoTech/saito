
//
// prepare the context for processing by the AI agent
//
function returnContext(context) {
  if (!context?.game) {
    return context;
  }

  const ordinary = context.ordinary === true;
  delete context.ordinary;
  delete context.decision;

  pruneContext(context);

  if (handleOpponentTurn(context)) {
    return context;
  }
  if (handleActionRound(context, ordinary)) {
    return context;
  }
  if (handleOps(context, ordinary)) {
    return context;
  }
  if (handleInfluence(context, ordinary)) {
    return context;
  }
  if (handleCoup(context, ordinary)) {
    return context;
  }
  if (handleRealignment(context, ordinary)) {
    return context;
  }

  return context;
}

//
// processes the response from the AI agent
//
function executeResponse(context, response) {

  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    return null;
  }

  const confirm = confirmMove(context);
  if (confirm && response.step) {
    return { move: confirm, hold: true, pending: response };
  }

  if (response.decision === 'action_round') {
    return executeActionRound(context, response);
  }
  if (response.decision === 'ops') {
    return executeOps(context, response);
  }
  if (response.decision === 'influence') {
    return executeInfluence(context, response);
  }
  if (response.decision === 'coup') {
    return executeCoup(context, response);
  }
  if (response.decision === 'realignment') {
    return executeRealignment(context, response);
  }

  return null;
}

function pruneContext(context) {
  const game = context.game;

  const countries = {};
  for (const [country, data] of Object.entries(game.countries || {})) {
    const kept = {};
    for (const field of ['us', 'ussr', 'control', 'bg', 'neighbours', 'region']) {
      if (data[field] !== undefined) {
        kept[field] = data[field];
      }
    }
    if (data.place === 1) {
      kept.place = 1;
    }
    countries[country] = kept;
  }

  const deck = (game.deck || []).map((item) => {
    const cards = {};
    for (const [card, data] of Object.entries(item.cards || {})) {
      const kept = {};
      for (const field of ['name', 'scoring', 'player', 'recurring', 'ops', 'bg']) {
        if (data[field] !== undefined) {
          kept[field] = data[field];
        }
      }
      cards[card] = kept;
    }
    return {
      cards,
      hand: item.hand,
      discards: item.discards,
      removed: item.removed
    };
  });

  const state = {};
  for (const field of [
    'dealt',
    'r1_placement',
    'placement',
    'headline',
    'headline_hash',
    'headline_card',
    'headline_xor',
    'headline_opponent_hash',
    'headline_opponent_card',
    'headline_opponent_xor',
    'round',
    'turn',
    'turn_in_round',
    'broke_control',
    'us_efcon_bonus',
    'player1_hold_cards',
    'player2_hold_cards',
    'opponent_cards_in_hand',
    'event_before_ops',
    'event_name',
    'player_to_go',
    'lower_defcon_on_coup',
    'vp_outstanding',
    'space_race_us',
    'space_race_ussr',
    'space_race_us_counter',
    'space_race_ussr_counter',
    'animal_in_space',
    'man_in_earth_orbit',
    'eagle_has_landed',
    'eagle_has_landed_bonus_taken',
    'space_station',
    'space_station_bonus_taken',
    'limit_coups',
    'limit_realignments',
    'limit_placement',
    'limit_spacerace',
    'limit_ignoredefcon',
    'se',
    'vp',
    'milops_us',
    'milops_ussr',
    'defcon',
    'wargames_concession',
    'defectors_pulled_in_headline',
    'move',
    'us_defcon_bonus',
    'ironlady_before_ops',
    'ussr_milops',
    'us_milops'
  ]) {
    if (game.state[field] !== undefined) {
      state[field] = game.state[field];
    }
  }

  const activeEvents = (events) => {
    const result = {};
    for (const [event, value] of Object.entries(events || {})) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const active = activeEvents(value);
        if (Object.keys(active).length > 0) {
          result[event] = active;
        }
      } else if (value) {
        result[event] = value;
      }
    }
    return result;
  };
  if (game.state.events) {
    const events = activeEvents(game.state.events);
    if (Object.keys(events).length > 0) {
      state.events = events;
    }
  }

  // A confirm menu restates a choice already made. Leave the one click that
  // carries it out. Headline and card-box prompts stay as shown.
  const menu = context.menu;
  const status = String(game.status || '');
  if (Array.isArray(menu) && menu.length >= 2) {
    const notes = [game.status];
    for (const item of menu) {
      notes.push(item?.label, item?.text, item?.context);
    }
    const text = notes.filter(Boolean).join('\n');
    let keep = '';
    if (/^confirm you want to play this event/i.test(status)) {
      keep = 'playevent';
    } else if (/^confirm you want to play for ops/i.test(status)) {
      keep = 'playevent';
    } else if (/^confirm you want to space /i.test(status)) {
      keep = 'spaceit';
    } else if (/this is your opponent's event/i.test(status)) {
      keep = 'playevent';
    } else if (/set defcon at \d+/i.test(text)) {
      keep = 'alert-ok';
    }
    if (keep) {
      const chosen = menu.filter((item) => {
        const id = choiceId(item);
        if (id === keep) {
          return true;
        }
        if (keep === 'alert-ok') {
          return String(item?.label || item?.text || '').trim().toLowerCase() === 'ok';
        }
        return false;
      });
      if (chosen.length === 1) {
        context.menu = chosen;
      }
    }
  }

  context.game = {
    player: game.player,
    queue: game.queue,
    status: game.status,
    vp_needed: game.vp_needed,
    countries,
    deck,
    state,
    log: game.log?.slice(-10)
  };
}

function handleOpponentTurn(context) {
  const menu = Array.isArray(context.menu) ? context.menu : [];
  if (menu.length === 1) {
    return false;
  }

  const seat = playerSeat(context.game);
  if (!seat) {
    context.decision = 'opponent_turn';
    context.menu = [];
    context.instructions = 'This seat cannot act.';
    return true;
  }

  const status = String(context.game.status || '');
  if (/^Waiting for\b/.test(status)) {
    context.decision = 'opponent_turn';
    context.menu = [];
    context.instructions = 'Waiting for the opponent to move. This player cannot act.';
    return true;
  }

  const asked = askedSide(status);
  if (asked && asked !== seat) {
    context.decision = 'opponent_turn';
    context.menu = [];
    context.instructions = 'The ' + asked.toUpperCase() + ' must decide. This player cannot act.';
    return true;
  }

  return false;
}

function handleActionRound(context, ordinary) {
  if (ordinary) {
    return false;
  }

  const game = context.game;
  const status = String(game.status || '');
  const seat = playerSeat(game);
  if (!/^(US|USSR) pick a card:\s*$/.test(status) || askedSide(status) !== seat) {
    return false;
  }
  if (String(game.player) !== String(game.state?.turn)) {
    return false;
  }

  const queue = Array.isArray(game.queue) ? game.queue : [];
  let playQueued = false;
  for (let i = 0; i < queue.length; i++) {
    if (String(queue[i] || '').split('\t')[0] === 'play') {
      playQueued = true;
    }
  }
  if (!playQueued) {
    return false;
  }
  if (game.state?.headline === 1 || game.state?.events?.unintervention) {
    return false;
  }

  const hand = Array.isArray(game.deck?.[0]?.hand) ? game.deck[0].hand : [];
  const offered = Array.isArray(context.menu) ? context.menu : [];
  if (offered.length === 0) {
    return false;
  }
  for (let i = 0; i < offered.length; i++) {
    if (hand.indexOf(choiceId(offered[i])) === -1) {
      return false;
    }
  }

  const lines = [];
  for (let i = 0; i < offered.length; i++) {
    const id = choiceId(offered[i]);
    const card = game.deck?.[0]?.cards?.[id] || {};
    let line = id + ' (' + (card.name || id) + ', ops ' + card.ops + ', ' + (card.player || 'neutral');
    if (card.scoring) {
      line += ', scoring';
    }
    line += ')';
    lines.push(line);
  }

  context.decision = 'action_round';
  context.instructions = `Choose a card from the hand and specify how it should be played. Return a JSON object.

Examples:

Event:
{"decision":"action_round","card":"nasser","play":"event"}

Space race:
{"decision":"action_round","card":"nasser","play":"space"}

Operations — influence:
{"decision":"action_round","card":"marshall","play":"ops","operation":"influence","placements":[{"country":"france","amount":4}]}

Operations — coup:
{"decision":"action_round","card":"marshall","play":"ops","operation":"coup","country":"iran"}

Operations — realignment:
{"decision":"action_round","card":"marshall","play":"ops","operation":"realignment","countries":["iran","syria"]}

Operations — space:
{"decision":"action_round","card":"marshall","play":"ops","operation":"space"}

Rules:
- play must be "event", "ops", or "space".
- operation must be "influence", "coup", "realignment", or "space".
- For influence, placements is an array of country and amount objects. Amount is the number of clicks on that country.
- Account for the card's full OP value when placing influence. Breaking control costs two placement points for one click.
- For realignment, countries contains one country per roll. A shorter list cancels the remaining rolls.
- Use country keys from game.countries.
- Scoring cards can only be played as events.
- Opponent-owned cards cannot be played as events.
- When playing an opponent-owned card for operations, include order as "before" or "after". Omit order otherwise.

Return only valid JSON.

Hand: ` + lines.join('; ');
  return true;
}

function executeActionRound(context, response) {
  if (!response.step) {
    const pending = validActionRound(context, response);
    if (!pending) {
      return { abort: true };
    }
    return { pending };
  }

  const status = String(context.game?.status || '');
  if (response.step === 'card') {
    const hit = findMenu(context, response.card);
    if (!hit) {
      return { abort: true };
    }
    return { move: hit, pending: { ...response, step: 'mode' } };
  }

  if (response.step === 'mode') {
    const hit = findMenu(context, response.play);
    if (!hit) {
      return { abort: true };
    }
    return { move: hit, pending: { ...response, step: 'after' } };
  }

  if (response.step === 'after') {
    if (findMenu(context, 'before_ops') && findMenu(context, 'after_ops')) {
      if (response.ordered) {
        return { abort: true };
      }
      const orderId = response.order === 'before' ? 'before_ops' : 'after_ops';
      const hit = findMenu(context, orderId);
      if (!hit) {
        return { abort: true };
      }
      return { move: hit, pending: { ...response, ordered: true } };
    }
    const confirmId = response.play === 'space' ? 'spaceit' : 'playevent';
    const confirm = findMenu(context, confirmId);
    if (confirm) {
      return { move: confirm, hold: true, pending: response };
    }
    if (findMenu(context, response.play)) {
      return { abort: true };
    }
    if (response.play !== 'ops') {
      return { done: true };
    }
    if (response.order && !response.ordered && /playing opponent card/i.test(status)) {
      return { abort: true };
    }
    if (/^(US|USSR) plays \d+ OPS:$/.test(status)) {
      return beginSuppliedOps(context, response);
    }
    if (/^(US|USSR) pick a card:\s*$/.test(status)) {
      return { done: true };
    }
    return { wait: true, pending: response };
  }

  if (response.step === 'operation' || response.step === 'targets') {
    return continueSupplied(context, response);
  }

  return { abort: true };
}

function beginSuppliedOps(context, response) {
  const result = executeOps(context, {
    decision: 'ops',
    operation: response.operation,
    step: 'choose'
  });
  return stitchAction(response, result, 'operation');
}

function continueSupplied(context, response) {
  if (response.step === 'targets' || response.ops_done) {
    return continueSuppliedTargets(context, response);
  }
  if (!response.follow) {
    return { abort: true };
  }

  const result = executeSupplied(context, response.follow);
  if (!result || result.abort) {
    return { abort: true };
  }
  if (!result.done) {
    return stitchAction(response, result, 'operation');
  }
  if (response.follow.decision !== 'ops') {
    return { done: true };
  }

  const advanced = keptAction(response);
  advanced.ops_done = true;
  advanced.step = 'targets';
  delete advanced.follow;
  return continueSuppliedTargets(context, advanced);
}

function continueSuppliedTargets(context, response) {
  if (response.follow) {
    const result = executeSupplied(context, response.follow);
    if (!result || result.abort) {
      return { abort: true };
    }
    if (result.done) {
      return { done: true };
    }
    return stitchAction(response, result, 'targets');
  }

  const status = String(context.game?.status || '');
  if (response.operation === 'influence' && /^Place (\d+) influence/.test(status) && Number(status.match(/^Place (\d+) influence/)[1]) > 0) {
    const result = executeInfluence(context, {
      decision: 'influence',
      clicks: response.clicks,
      index: 0,
      step: 'click'
    });
    return stitchAction(response, result, 'targets');
  }
  if (response.operation === 'coup' && /^Pick a country to coup/.test(status)) {
    const result = executeCoup(context, {
      decision: 'coup',
      country: response.country,
      step: 'click'
    });
    return stitchAction(response, result, 'targets');
  }
  if (response.operation === 'realignment' && /^Pick a target to realign \(\d+ rolls\)/.test(status)) {
    const result = executeRealignment(context, {
      decision: 'realignment',
      countries: response.countries,
      index: 0,
      step: 'click'
    });
    return stitchAction(response, result, 'targets');
  }
  if (response.operation === 'space') {
    return { done: true };
  }
  if (/^(US|USSR) pick a card:\s*$/.test(status)) {
    return { done: true };
  }
  return { wait: true, pending: { ...response, step: 'targets' } };
}

function executeSupplied(context, follow) {
  if (follow.decision === 'ops') {
    return executeOps(context, follow);
  }
  if (follow.decision === 'influence') {
    return executeInfluence(context, follow);
  }
  if (follow.decision === 'coup') {
    return executeCoup(context, follow);
  }
  if (follow.decision === 'realignment') {
    return executeRealignment(context, follow);
  }
  return { abort: true };
}

function stitchAction(response, result, step) {
  if (!result || result.abort) {
    return { abort: true };
  }
  if (result.done) {
    return { done: true };
  }
  const pending = keptAction(response);
  pending.step = step;
  pending.follow = result.pending;
  const out = { pending };
  if (result.move) {
    out.move = result.move;
  }
  if (result.hold) {
    out.hold = true;
  }
  return out;
}

function keptAction(response) {
  return {
    decision: 'action_round',
    card: response.card,
    play: response.play,
    order: response.order || '',
    operation: response.operation || '',
    clicks: response.clicks,
    country: response.country,
    countries: response.countries,
    ordered: response.ordered === true,
    ops_done: response.ops_done === true
  };
}

function handleOps(context, ordinary) {
  if (ordinary) {
    return false;
  }

  const status = String(context.game?.status || '');
  const seat = playerSeat(context.game);
  if (!/^(US|USSR) plays \d+ OPS:$/.test(status) || askedSide(status) !== seat) {
    return false;
  }

  const available = [];
  if (findMenu(context, 'place')) {
    available.push('influence');
  }
  if (findMenu(context, 'coup')) {
    available.push('coup');
  }
  if (findMenu(context, 'realign')) {
    available.push('realignment');
  }
  if (findMenu(context, 'space')) {
    available.push('space');
  }
  if (findMenu(context, 'cancel_cmc')) {
    available.push('cancel_cmc');
  }
  if (available.length === 0) {
    return false;
  }

  const choices = available.filter((operation) => {
    return operation === 'influence' || operation === 'coup' || operation === 'realignment';
  });
  context.decision = 'ops';
  context.instructions = [
    status,
    'Choose the operation and the targets needed to execute it. Return JSON.',
    'Influence: {"decision":"ops","operation":"influence","placements":[{"country":"france","amount":1}]}',
    'Coup: {"decision":"ops","operation":"coup","country":"iran"}',
    'Realignment: {"decision":"ops","operation":"realignment","countries":["iran"]}',
    'operation is ' + choices.join(', ') + '.',
    'For influence, placements contains country and amount entries. amount is the number of clicks on that country.',
    'For coup, country identifies the target.',
    'For realignment, countries lists the target countries, one per roll. A shorter list cancels remaining rolls.',
    'Use country keys from game.countries. Targets must be legal under the game rules.',
    'Respect the available OP budget. For influence, account for placement costs, including the two-point cost of breaking control.',
    available.includes('space') || available.includes('cancel_cmc')
      ? 'This menu also allows: ' + available.filter((operation) => operation === 'space' || operation === 'cancel_cmc').join(', ') + '. Those need no targets.'
      : ''
  ].filter(Boolean).join(' ');
  return true;
}

function executeOps(context, response) {
  const menuId = {
    influence: 'place',
    coup: 'coup',
    realignment: 'realign',
    space: 'space',
    cancel_cmc: 'cancel_cmc'
  };

  if (!response.step) {
    const operation = String(response.operation || '').trim();
    const id = menuId[operation];
    if (!id || !findMenu(context, id)) {
      return { abort: true };
    }
    const targets = opsTargets(context, operation, response);
    if (!targets) {
      return { abort: true };
    }
    return { pending: { decision: 'ops', operation, ...targets, step: 'choose' } };
  }

  const status = String(context.game?.status || '');
  if (response.step === 'choose') {
    const hit = findMenu(context, menuId[response.operation]);
    if (!hit) {
      return { abort: true };
    }
    return { move: hit, pending: { ...response, step: 'after', before: status } };
  }

  if (response.step === 'after') {
    if (response.before && status === response.before) {
      return { abort: true };
    }
    if (response.operation === 'space') {
      const confirm = findMenu(context, 'spaceit');
      if (confirm) {
        return { move: confirm, hold: true, pending: response };
      }
    }
    const targets = continueOpsTargets(context, response);
    if (targets) {
      return targets;
    }
    return { done: true };
  }

  return { abort: true };
}

function opsTargets(context, operation, response) {
  if (operation === 'influence') {
    const clicks = influenceClicks(context, response.placements, false);
    if (!clicks) {
      return null;
    }
    return { placements: response.placements };
  }
  if (operation === 'coup') {
    const country = String(response.country || '').trim();
    if (!country || context.game?.countries?.[country] == null) {
      return null;
    }
    return { country };
  }
  if (operation === 'realignment') {
    if (!Array.isArray(response.countries) || response.countries.length === 0) {
      return null;
    }
    const countries = [];
    for (let i = 0; i < response.countries.length; i++) {
      const country = String(response.countries[i] || '').trim();
      if (!country || context.game?.countries?.[country] == null) {
        return null;
      }
      countries.push(country);
    }
    return { countries };
  }
  if (operation === 'space' || operation === 'cancel_cmc') {
    return {};
  }
  return null;
}

function continueOpsTargets(context, response) {
  const status = String(context.game?.status || '');
  if (response.operation === 'influence' && response.placements) {
    const match = status.match(/^Place (\d+) influence/);
    if (!match || Number(match[1]) <= 0) {
      if (/^(US|USSR) pick a card:\s*$/.test(status)) {
        return { done: true };
      }
      return { wait: true, pending: response };
    }
    const prepared = executeInfluence(context, {
      decision: 'influence',
      placements: response.placements
    });
    if (!prepared || prepared.abort || !prepared.pending) {
      return prepared || { abort: true };
    }
    return executeInfluence(context, prepared.pending);
  }
  if (response.operation === 'coup' && response.country) {
    if (!/^Pick a country to coup/.test(status)) {
      if (/^(US|USSR) pick a card:\s*$/.test(status)) {
        return { done: true };
      }
      return { wait: true, pending: response };
    }
    const prepared = executeCoup(context, {
      decision: 'coup',
      country: response.country
    });
    if (!prepared || prepared.abort || !prepared.pending) {
      return prepared || { abort: true };
    }
    return executeCoup(context, prepared.pending);
  }
  if (response.operation === 'realignment' && response.countries) {
    const rolls = status.match(/^Pick a target to realign \((\d+) rolls\)/);
    if (!rolls || Number(rolls[1]) <= 0) {
      if (/^(US|USSR) pick a card:\s*$/.test(status)) {
        return { done: true };
      }
      return { wait: true, pending: response };
    }
    const prepared = executeRealignment(context, {
      decision: 'realignment',
      countries: response.countries
    });
    if (!prepared || prepared.abort || !prepared.pending) {
      return prepared || { abort: true };
    }
    return executeRealignment(context, prepared.pending);
  }
  return null;
}

function handleInfluence(context, ordinary) {
  if (ordinary) {
    return false;
  }

  const status = String(context.game?.status || '');
  const match = status.match(/^Place (\d+) influence/);
  if (!match || Number(match[1]) <= 0) {
    return false;
  }

  const legal = [];
  const countries = context.game.countries || {};
  for (const [country, data] of Object.entries(countries)) {
    if (data?.place === 1) {
      legal.push(country);
    }
  }

  context.decision = 'influence';
  context.instructions = [
    status + '.',
    'Respond with JSON:',
    '{"decision":"influence","placements":[{"country":"france","amount":1}]}',
    'placements contains country and amount entries. amount is the number of clicks on that country.',
    'Respect the influence still to place. Breaking control costs two placement points for one click.',
    'Use country keys from game.countries. Targets must be legal under the game rules.',
    legal.length ? 'Legal countries: ' + legal.join(', ') + '.' : ''
  ].filter(Boolean).join(' ');
  return true;
}

function executeInfluence(context, response) {
  if (!response.step) {
    const clicks = influenceClicks(context, response.placements);
    if (!clicks) {
      return { abort: true };
    }
    return { pending: { decision: 'influence', clicks, index: 0, step: 'click' } };
  }

  const status = String(context.game?.status || '');
  if (response.step !== 'click') {
    return { abort: true };
  }
  if (response.before && status === response.before) {
    return { abort: true };
  }

  const remaining = status.match(/^Place (\d+) influence/);
  if (!remaining || Number(remaining[1]) <= 0) {
    return { done: true };
  }
  if (response.index >= response.clicks.length) {
    return { abort: true };
  }

  const country = response.clicks[response.index];
  return {
    move: countryClick(context, country),
    pending: { ...response, index: response.index + 1, before: status }
  };
}

function handleCoup(context, ordinary) {
  if (ordinary) {
    return false;
  }

  const status = String(context.game?.status || '');
  if (!/^Pick a country to coup/.test(status)) {
    return false;
  }

  const seat = playerSeat(context.game);
  const lines = [];
  for (const [country, data] of Object.entries(context.game.countries || {})) {
    const enemy = seat === 'us' ? data?.ussr : data?.us;
    if (!(enemy > 0)) {
      continue;
    }
    let line = country + ' (' + (data.region || 'unknown');
    if (data.bg) {
      line += ', battleground';
    }
    line += ', US ' + data.us + ', USSR ' + data.ussr + ')';
    lines.push(line);
  }

  context.decision = 'coup';
  context.instructions = [
    'Respond with JSON:',
    '{"decision":"coup","country":"iran"}',
    'country identifies the target. It is clicked once.',
    'Use country keys from game.countries. The target must be legal under the game rules.',
    'Countries with enemy influence: ' + lines.join('; ')
  ].join(' ');
  return true;
}

function executeCoup(context, response) {
  const status = String(context.game?.status || '');
  if (!response.step) {
    const country = String(response.country || '').trim();
    if (!country || context.game?.countries?.[country] == null) {
      return { abort: true };
    }
    return { pending: { decision: 'coup', country, step: 'click' } };
  }

  if (response.step !== 'click') {
    return { abort: true };
  }
  if (response.before) {
    if (status === response.before) {
      return { abort: true };
    }
    return { done: true };
  }
  if (!/^Pick a country to coup/.test(status)) {
    return { abort: true };
  }

  return {
    move: countryClick(context, response.country),
    pending: { ...response, before: status }
  };
}

function handleRealignment(context, ordinary) {
  if (ordinary) {
    return false;
  }

  const status = String(context.game?.status || '');
  const match = status.match(/^Pick a target to realign \((\d+) rolls\)/);
  if (!match || Number(match[1]) <= 0) {
    return false;
  }

  const seat = playerSeat(context.game);
  const lines = [];
  for (const [country, data] of Object.entries(context.game.countries || {})) {
    const enemy = seat === 'us' ? data?.ussr : data?.us;
    if (!(enemy > 0)) {
      continue;
    }
    lines.push(country + ' (' + (data.region || 'unknown') + ', US ' + data.us + ', USSR ' + data.ussr + ')');
  }

  context.decision = 'realignment';
  context.instructions = [
    status,
    'Respond with JSON:',
    '{"decision":"realignment","countries":["iran"]}',
    'countries lists the target countries, one per roll. A shorter list cancels remaining rolls.',
    'Use country keys from game.countries. Targets must be legal under the game rules.',
    'Countries with enemy influence: ' + lines.join('; ')
  ].join(' ');
  return true;
}

function executeRealignment(context, response) {
  const status = String(context.game?.status || '');
  if (!response.step) {
    if (!Array.isArray(response.countries) || response.countries.length === 0) {
      return { abort: true };
    }
    const countries = [];
    for (let i = 0; i < response.countries.length; i++) {
      const country = String(response.countries[i] || '').trim();
      if (!country || context.game?.countries?.[country] == null) {
        return { abort: true };
      }
      countries.push(country);
    }
    return { pending: { decision: 'realignment', countries, index: 0, step: 'click' } };
  }

  if (response.step === 'cancel') {
    if (response.before && status === response.before) {
      return { abort: true };
    }
    return { done: true };
  }
  if (response.step !== 'click') {
    return { abort: true };
  }
  if (response.before && status === response.before) {
    return { abort: true };
  }

  const rolls = status.match(/^Pick a target to realign \((\d+) rolls\)/);
  if (!rolls || Number(rolls[1]) <= 0) {
    return { done: true };
  }
  if (response.index >= response.countries.length) {
    const end = findMenu(context, 'cancelrealign');
    if (!end) {
      return { abort: true };
    }
    return {
      move: end,
      pending: { ...response, step: 'cancel', before: status }
    };
  }

  return {
    move: countryClick(context, response.countries[response.index]),
    pending: { ...response, index: response.index + 1, before: status }
  };
}

function validActionRound(context, response) {
  const card = String(response.card || '').trim();
  const play = String(response.play || '').trim();
  const hand = Array.isArray(context.game?.deck?.[0]?.hand) ? context.game.deck[0].hand : [];
  if (!card || hand.indexOf(card) === -1) {
    return null;
  }
  if (play !== 'event' && play !== 'ops' && play !== 'space') {
    return null;
  }

  const ids = menuIds(context);
  let menuHasHand = false;
  for (let i = 0; i < ids.length; i++) {
    if (hand.indexOf(ids[i]) !== -1) {
      menuHasHand = true;
    }
  }
  if (menuHasHand && ids.indexOf(card) === -1) {
    return null;
  }

  const info = context.game?.deck?.[0]?.cards?.[card] || {};
  const scoring = info.scoring === 1 || info.scoring === true;
  if (scoring && play !== 'event') {
    return null;
  }

  const owner = String(info.player || '');
  const seat = playerSeat(context.game);
  const opponent = (owner === 'us' || owner === 'ussr') && owner !== seat;
  if (opponent && play === 'event') {
    return null;
  }

  let order = '';
  if (play === 'ops' && opponent) {
    order = String(response.order || '').trim();
    if (order !== 'before' && order !== 'after') {
      return null;
    }
  } else if (response.order) {
    return null;
  }

  const operation = String(response.operation || '').trim();
  let clicks;
  let country = '';
  let countries;
  if (play === 'ops') {
    if (operation === 'influence') {
      clicks = influenceClicks(context, response.placements, false);
      if (!clicks || response.country || response.countries) {
        return null;
      }
    } else if (operation === 'coup') {
      country = String(response.country || '').trim();
      if (!country || context.game?.countries?.[country] == null || response.placements || response.countries) {
        return null;
      }
    } else if (operation === 'realignment') {
      if (!Array.isArray(response.countries) || response.countries.length === 0 || response.placements || response.country) {
        return null;
      }
      countries = [];
      for (let i = 0; i < response.countries.length; i++) {
        const name = String(response.countries[i] || '').trim();
        if (!name || context.game?.countries?.[name] == null) {
          return null;
        }
        countries.push(name);
      }
    } else if (operation === 'space') {
      if (response.placements || response.country || response.countries) {
        return null;
      }
    } else {
      return null;
    }
  } else if (operation || response.placements || response.country || response.countries) {
    return null;
  }

  return {
    decision: 'action_round',
    card,
    play,
    order,
    operation,
    clicks,
    country,
    countries,
    step: 'card'
  };
}

function influenceClicks(context, placements, enforcePlace = true) {
  if (!Array.isArray(placements) || placements.length === 0) {
    return null;
  }

  const countries = context.game?.countries || {};
  let marked = false;
  if (enforcePlace) {
    for (const data of Object.values(countries)) {
      if (data?.place === 1) {
        marked = true;
      }
    }
  }

  const clicks = [];
  for (let i = 0; i < placements.length; i++) {
    const country = String(placements[i]?.country || '').trim();
    const amount = placements[i]?.amount;
    if (!country || countries[country] == null) {
      return null;
    }
    if (marked && countries[country].place !== 1) {
      return null;
    }
    if (!Number.isInteger(amount) || amount < 1) {
      return null;
    }
    for (let n = 0; n < amount; n++) {
      clicks.push(country);
    }
  }
  return clicks;
}

function playerSeat(game) {
  const player = String(game?.player ?? '');
  if (player === '1') {
    return 'ussr';
  }
  if (player === '2') {
    return 'us';
  }
  return '';
}

function askedSide(status) {
  const match = /^(US|USSR)\b/.exec(status);
  if (!match) {
    return '';
  }
  if (match[1] === 'US') {
    return 'us';
  }
  return 'ussr';
}

function choiceId(item) {
  const id = String(item?.id || '').trim();
  if (id) {
    return id;
  }
  const identifier = String(item?.identifier || '');
  const hash = identifier.lastIndexOf('#');
  if (hash < 0) {
    return '';
  }
  return identifier.slice(hash + 1).split('>')[0];
}

function menuIds(context) {
  const menu = Array.isArray(context?.menu) ? context.menu : [];
  const ids = [];
  for (let i = 0; i < menu.length; i++) {
    const id = choiceId(menu[i]);
    if (id) {
      ids.push(id);
    }
  }
  return ids;
}

function findMenu(context, id) {
  const menu = Array.isArray(context?.menu) ? context.menu : [];
  for (let i = 0; i < menu.length; i++) {
    if (choiceId(menu[i]) === id && menu[i]?.identifier) {
      return menu[i].identifier;
    }
  }
  return '';
}

function countryClick(context, country) {
  const listed = findMenu(context, country);
  if (listed) {
    return listed;
  }
  return 'div#' + country;
}

function confirmMove(context) {
  const menu = Array.isArray(context?.menu) ? context.menu : [];
  if (menu.length !== 1 || !menu[0]?.identifier) {
    return '';
  }
  const id = choiceId(menu[0]);
  if (id === 'playevent' || id === 'spaceit' || id === 'alert-ok') {
    return menu[0].identifier;
  }
  const label = String(menu[0].label || menu[0].text || '').trim().toLowerCase();
  if (label === 'ok') {
    return menu[0].identifier;
  }
  return '';
}

module.exports = { returnContext, executeResponse };
