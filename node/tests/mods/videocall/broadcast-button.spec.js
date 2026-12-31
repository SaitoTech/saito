const { JSDOM } = require('jsdom');
const { Swarmcasts } = require('../../../mods/videocall/lib/swarmcast');
const Twitter = require('../../../mods/videocall/lib/twitter');

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;

function button(id, className) {
  document.body.innerHTML = `<div id="${id}" class="${className}"><label>Swarmcast</label><i></i></div>`;
  return document.getElementById(id);
}

function harness(controlId = 'broadcast-control') {
  const control = button(controlId, 'swarmcast onair');
  const mod = {
    broadcastControlId: controlId,
    swarmcast: null,
    youtube: { state: 'idle', resuming: false },
    twitter: { broadcast_state: 'idle', resuming: false }
  };
  return { control, mod, swarmcasts: new Swarmcasts(mod) };
}

describe('broadcast button active state', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('stays inactive when only a destination is configured', () => {
    const { control, mod, swarmcasts } = harness();
    mod.youtube.state = 'ready';
    mod.twitter.broadcast_state = 'preparing';
    swarmcasts.setBroadcasting();
    expect(control.classList.contains('recording')).toBe(false);
  });

  test('turns red for an active Swarmcast, YouTube, or Twitter broadcast', () => {
    const { control, mod, swarmcasts } = harness();

    mod.swarmcast = { id: 'pub-1' };
    swarmcasts.setBroadcasting();
    expect(control.classList.contains('recording')).toBe(true);

    mod.swarmcast = null;
    swarmcasts.setBroadcasting();
    expect(control.classList.contains('recording')).toBe(false);

    mod.youtube.state = 'broadcasting';
    swarmcasts.setBroadcasting();
    expect(control.classList.contains('recording')).toBe(true);

    mod.youtube.state = 'idle';
    swarmcasts.setBroadcasting();
    expect(control.classList.contains('recording')).toBe(false);

    mod.twitter.broadcast_state = 'starting';
    swarmcasts.setBroadcasting();
    expect(control.classList.contains('recording')).toBe(true);

    mod.twitter.broadcast_state = 'idle';
    swarmcasts.setBroadcasting();
    expect(control.classList.contains('recording')).toBe(false);
  });

  test('reapplies the active state after the toolbar button is recreated', () => {
    const { mod, swarmcasts } = harness();
    mod.swarmcast = { id: 'pub-1' };
    swarmcasts.setBroadcasting();

    const rebuilt = button('broadcast-control', 'swarmcast onair');
    expect(rebuilt.classList.contains('recording')).toBe(false);
    swarmcasts.setBroadcasting();
    expect(rebuilt.classList.contains('recording')).toBe(true);
  });

  test('Twitter state changes refresh the broadcast button', () => {
    const updates = [];
    const twitter = new Twitter({
      app: { BROWSER: 0 },
      setBroadcasting() {
        updates.push(this.twitter.broadcast_state);
      }
    });
    twitter.mod.twitter = twitter;

    twitter.setState('ready', 'configured');
    twitter.setState('broadcasting', 'live');
    twitter.setState('idle', 'stopped');

    expect(updates).toEqual(['ready', 'broadcasting', 'idle']);
  });
});
