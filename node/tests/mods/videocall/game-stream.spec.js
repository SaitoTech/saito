const Videocall = require('../../../mods/videocall/videocall');

function liveStream() {
  return {
    getTracks: () => [{ readyState: 'live' }]
  };
}

function harness() {
  const created = Object.create(Videocall.prototype);
  created.app = {
    connection: { on: jest.fn() }
  };
  created.attachStyleSheets = jest.fn();
  created.broadcastLaunchInProgress = false;
  created.createRoom = jest.fn(() => {
    created.room_obj = {
      call_id: 'local-room',
      host_public_key: 'host',
      call_peers: []
    };
  });
  created.initializeCallInterface = jest.fn((settings) => {
    created.callSettings = settings;
    created.CallInterface = { embedded: settings.presentation === 'embedded' };
    created.streams = created.streams || {
      active: false,
      localStream: null,
      start: jest.fn()
    };
    created.streams.active = true;
  });
  created.showSwarmcast = jest.fn();
  created.resetCall = jest.fn(() => {
    created.room_obj = null;
    created.CallInterface = null;
    created.streams = null;
    created.local_media_ready = null;
  });
  created.beginGameCall = jest.fn();
  created.dialer = { establishStunCallWithPeers: jest.fn() };
  return created;
}

function establish(created) {
  created.room_obj = {
    call_id: 'existing-room',
    host_public_key: 'host',
    ui: 'video',
    call_peers: ['peer-a']
  };
  created.CallInterface = { embedded: true };
  created.streams = {
    active: true,
    localStream: liveStream(),
    start: jest.fn()
  };
}

describe('game menu Stream', () => {
  const originalAlert = global.salert;

  beforeEach(() => {
    global.salert = jest.fn();
  });

  afterEach(() => {
    global.salert = originalAlert;
  });

  test('adds Stream under Game for a one-player game and leaves Start Call off', () => {
    const created = harness();
    const menu = created.respondTo('game-menu', { game: { players: ['solo'] } });

    expect(menu).toEqual(
      expect.objectContaining({
        id: 'game-game',
        text: 'Game'
      })
    );
    expect(menu.submenus).toEqual([
      expect.objectContaining({
        parent: 'game-game',
        text: 'Stream',
        id: 'game-stream'
      })
    ]);
  });

  test('keeps Chat Start Call for a multiplayer game and still adds Stream', () => {
    const created = harness();
    const menu = created.respondTo('game-menu', { game: { players: ['a', 'b'] } });

    expect(menu).toEqual(
      expect.objectContaining({
        id: 'game-social',
        text: 'Chat'
      })
    );
    expect(menu.submenus.map((item) => item.id)).toEqual(['game-stream', 'start-group-video-chat']);
    expect(menu.submenus[0]).toEqual(
      expect.objectContaining({
        parent: 'game-game',
        text: 'Stream'
      })
    );
    expect(menu.submenus[1]).toEqual(
      expect.objectContaining({
        parent: 'game-social',
        text: 'Start Call'
      })
    );
  });

  test('starts a local embedded call, waits for media, then opens broadcasting', async () => {
    const created = harness();
    created.initializeCallInterface = jest.fn((settings) => {
      created.callSettings = settings;
      created.CallInterface = { embedded: true };
      created.streams = {
        active: true,
        localStream: null,
        start: jest.fn(async () => {
          created.streams.localStream = liveStream();
        })
      };
    });

    await created.startGameStream();

    expect(created.createRoom).toHaveBeenCalledTimes(1);
    expect(created.callSettings).toEqual({
      ui: 'video',
      audio: true,
      video: true,
      presentation: 'embedded'
    });
    expect(created.streams.start).toHaveBeenCalledTimes(1);
    expect(created.showSwarmcast).toHaveBeenCalledTimes(1);
    expect(created.beginGameCall).not.toHaveBeenCalled();
    expect(created.dialer.establishStunCallWithPeers).not.toHaveBeenCalled();
    expect(created.room_obj.call_peers).toEqual([]);
  });

  test('reuses an established call and only opens broadcasting', async () => {
    const created = harness();
    establish(created);

    await created.startGameStream();

    expect(created.createRoom).not.toHaveBeenCalled();
    expect(created.initializeCallInterface).not.toHaveBeenCalled();
    expect(created.streams.start).not.toHaveBeenCalled();
    expect(created.showSwarmcast).toHaveBeenCalledTimes(1);
    expect(created.room_obj.call_peers).toEqual(['peer-a']);
  });

  test('waits for a partially started call instead of creating another room', async () => {
    const created = harness();
    created.room_obj = { call_id: 'starting-room', host_public_key: 'host', call_peers: [] };
    created.CallInterface = { embedded: true };
    created.streams = {
      active: true,
      localStream: null,
      start: jest.fn()
    };
    created.local_media_ready = Promise.resolve().then(() => {
      created.streams.localStream = liveStream();
    });

    await created.startGameStream();

    expect(created.createRoom).not.toHaveBeenCalled();
    expect(created.initializeCallInterface).not.toHaveBeenCalled();
    expect(created.streams.start).not.toHaveBeenCalled();
    expect(created.showSwarmcast).toHaveBeenCalledTimes(1);
  });

  test('does not open broadcasting when local media fails to start', async () => {
    const created = harness();
    created.initializeCallInterface = jest.fn(() => {
      created.CallInterface = { embedded: true };
      created.streams = {
        active: true,
        localStream: null,
        start: jest.fn(async () => {
          throw new Error('Permission denied');
        })
      };
    });

    await created.startGameStream();

    expect(created.showSwarmcast).not.toHaveBeenCalled();
    expect(created.resetCall).toHaveBeenCalledTimes(1);
    expect(global.salert).toHaveBeenCalled();
  });
});
