jest.mock('../../../mods/graffiti/lib/board-state', () => ({ default: class BoardState {} }));
jest.mock('../../../mods/graffiti/lib/color-converter', () => ({ default: {} }));
jest.mock('../../../mods/graffiti/index', () => jest.fn());

const Graffiti = require('../../../mods/graffiti/graffiti');

function makeGraffiti() {
  return Object.assign(Object.create(Graffiti.prototype), {
    name: 'Graffiti',
    app: { BROWSER: 0, storage: { queryDatabase: jest.fn(), runDatabase: jest.fn() } },
    boardWidth: 800,
    boardHeight: 600,
    txOrderPrecision: 6,
    serveBoard: true,
    browser_active: false
  });
}

describe('Graffiti named board peer operation', () => {
  test('accepts supported board dimensions and rejects malformed or excessive dimensions', () => {
    const graffiti = makeGraffiti();

    expect(graffiti.isValidSize([800, 600])).toBe(true);
    expect(graffiti.isValidSize([1, 1])).toBe(true);
    for (const invalid of [
      undefined,
      null,
      {},
      [],
      [800],
      [800, 600, 1],
      [0, 1],
      [-1, 1],
      [1, -1],
      [1.5, 1],
      [1, Infinity],
      [Number.MAX_VALUE, 1]
    ]) {
      expect(graffiti.isValidSize(invalid)).toBe(false);
    }
  });

  test('checks serialized PNG dimensions before decoding image data', () => {
    const graffiti = makeGraffiti();
    const png = Buffer.alloc(24);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png, 0);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(800, 16);
    png.writeUInt32BE(600, 20);

    expect(graffiti.isValidPngBuffer(png, 800, 600)).toBe(true);
    expect(graffiti.isValidPngBuffer(png, 800, 599)).toBe(false);
  });

  test('uses a fixed local database query and skips malformed stored rows', async () => {
    const graffiti = makeGraffiti();
    graffiti.boardState = { setTile: jest.fn() };
    graffiti.app.storage.queryDatabase.mockResolvedValue([
      { i: 1, j: 2, red: 3, green: 4, blue: 5, alpha: null, ordinal: Date.now() },
      { i: -1, j: 2, red: 3, green: 4, blue: 5, alpha: 255, ordinal: Date.now() }
    ]);

    await graffiti.loadTilesFromDatabase();

    const [sql, params, databaseName] = graffiti.app.storage.queryDatabase.mock.calls[0];
    expect(sql).toContain('SELECT i, j, red, green, blue, alpha, ordinal');
    expect(sql).toContain('i < $width AND j < $height');
    expect(sql).not.toContain('SELECT *');
    expect(params).toEqual({ $width: 800, $height: 600 });
    expect(databaseName).toBe('graffiti');
    expect(graffiti.boardState.setTile).toHaveBeenCalledTimes(1);
  });

  test('serves only validated confirmed board data in the existing serialized format', async () => {
    const graffiti = makeGraffiti();
    const board = [[{ rgbaColor: { red: 1, green: 2, blue: 3, alpha: 255 }, ordinal: Date.now() }]];
    graffiti.boardState = { getConfirmedBoard: jest.fn(() => board) };
    graffiti.buffer_fromBoard = jest.fn(async () => Buffer.from('serialized-board'));
    let response;

    const handled = await graffiti.handlePeerTransaction(
      graffiti.app,
      { returnMessage: () => ({ request: 'graffiti: serve board', data: [1, 1] }) },
      { publicKey: 'peer' },
      (value) => { response = value; }
    );

    expect(handled).toBe(1);
    expect(response).toBe('serialized-board');
    expect(graffiti.boardState.getConfirmedBoard).toHaveBeenCalledWith(1, 1);
    expect(graffiti.buffer_fromBoard).toHaveBeenCalledWith(board);
  });

  test('rejects malformed dimensions and malformed stored board data before serialization', async () => {
    const graffiti = makeGraffiti();
    graffiti.boardState = { getConfirmedBoard: jest.fn(() => [[{ malformed: true }]]) };
    graffiti.buffer_fromBoard = jest.fn();

    const call = async (data) => {
      let response;
      const handled = await graffiti.handlePeerTransaction(
        graffiti.app,
        { returnMessage: () => ({ request: 'graffiti: serve board', data }) },
        { publicKey: 'peer' },
        (value) => { response = value; }
      );
      return { handled, response };
    };

    expect(await call([1, 1.25])).toEqual({
      handled: 1,
      response: { err: 'Invalid Graffiti board dimensions' }
    });
    expect(await call([1, 1])).toEqual({
      handled: 1,
      response: { err: 'Graffiti board data is unavailable' }
    });
    expect(graffiti.buffer_fromBoard).not.toHaveBeenCalled();
  });

  test('a failed named request rejects without invoking any SQL fallback', async () => {
    const graffiti = makeGraffiti();
    graffiti.app.network = {
      sendRequestAsTransaction: jest.fn((request, data, callback) => {
        expect(request).toBe('graffiti: serve board');
        expect(data).toEqual([800, 600]);
        callback({ err: 'unavailable' });
      })
    };
    graffiti.sendPeerDatabaseRequestWithFilter = jest.fn(() => {
      throw new Error('legacy database fallback called');
    });

    await expect(graffiti.fetchBoardFromPeer({ publicKey: 'peer' })).rejects.toThrow(
      'Invalid board response'
    );
    expect(graffiti.sendPeerDatabaseRequestWithFilter).not.toHaveBeenCalled();
    expect(graffiti.app.storage.queryDatabase).not.toHaveBeenCalled();
  });

  test('rejects unknown and legacy generic Graffiti requests before superclass handling', async () => {
    const graffiti = makeGraffiti();
    let response;

    const handled = await graffiti.handlePeerTransaction(
      graffiti.app,
      {
        returnMessage: () => ({
          request: 'graffiti load tiles',
          data: { dbname: '../other', select: '*', tablename: 'tiles' }
        })
      },
      { publicKey: 'peer' },
      (value) => { response = value; }
    );

    expect(handled).toBe(1);
    expect(response).toEqual({ err: 'Unsupported Graffiti request' });
    expect(graffiti.app.storage.queryDatabase).not.toHaveBeenCalled();
  });
});
