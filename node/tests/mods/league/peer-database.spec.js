jest.mock('../../../mods/league/lib/rankings', () => jest.fn());
jest.mock('../../../mods/league/lib/leaderboard', () => jest.fn());
jest.mock('../../../mods/league/lib/main', () => jest.fn());
jest.mock('../../../mods/league/lib/overlays/join', () => jest.fn());
jest.mock('../../../mods/league/lib/overlays/league', () => jest.fn());

const League = require('../../../mods/league/league');
const path = require('path');

describe('League peer database requests', () => {
  let league;
  let sqlCalls;
  let genericQuery;

  beforeEach(() => {
    sqlCalls = [];
    genericQuery = jest.fn();
    const app = {
      BROWSER: 0,
      storage: {
        queryDatabase: genericQuery,
        data_dir: '/isolated-data',
        returnPath: () => path,
        returnFileSystem: () => ({
          existsSync: () => true,
          statSync: () => ({ isFile: () => true })
        }),
        returnDatabaseByName: jest.fn(async (name) => {
          expect(name).toBe('league');
          return {
            all: async (sql, params) => {
              sqlCalls.push({ sql, params });
              return [{ publickey: 'player-key', score: 8, email_verified: 1 }];
            }
          };
        })
      }
    };
    league = Object.assign(Object.create(League.prototype), { app });
    const Database = require('../../../mods/league/lib/database');
    league.database = new Database(app);
  });

  async function request(name, data) {
    let response;
    const handled = await league.handlePeerTransaction(
      league.app,
      { returnMessage: () => ({ request: name, data }) },
      { publicKey: 'remote-peer' },
      (value) => {
        response = value;
      }
    );
    return { handled, response };
  }

  test('handles the four explicit read operations', async () => {
    for (const [name, data] of [
      ['league: fetch public leagues', {}],
      ['league: fetch selected leagues', { leagueIds: ['abc123'] }],
      ['league: fetch rankings', { leagueIds: ['abc123'] }],
      ['league: fetch leaderboard', { leagueId: 'abc123' }]
    ]) {
      const result = await request(name, data);
      expect(result.handled).toBe(1);
      expect(result.response.err).toBe('');
      expect(result.response.rows).toEqual([
        { publickey: 'player-key', score: 8, email_verified: 1 }
      ]);
    }
    expect(sqlCalls).toHaveLength(4);
  });

  test('rejects extra fields, malformed IDs, unknown League requests, and legacy SQL requests', async () => {
    for (const [name, data] of [
      ['league: fetch public leagues', { sql: 'ATTACH DATABASE' }],
      ['league: fetch selected leagues', { leagueIds: ['abc123'], dbname: '../x' }],
      ['league: fetch rankings', { leagueIds: ['abc123; DROP TABLE players'] }],
      ['league: fetch leaderboard', { leagueId: '../other' }],
      ['league: arbitrary operation', { table: 'players' }],
      ['league load players', { select: '*', dbname: 'league', tablename: 'players', where: '' }]
    ]) {
      const result = await request(name, data);
      expect(result.handled).toBe(1);
      expect(result.response).toEqual({ err: 'Invalid League request' });
    }
    expect(sqlCalls).toHaveLength(0);
    expect(genericQuery).not.toHaveBeenCalled();
  });

  test('does not serve database reads from a browser instance', async () => {
    league.app.BROWSER = 1;
    const result = await request('league: fetch public leagues', {});
    expect(result).toEqual({ handled: 1, response: { err: 'League data is unavailable' } });
    expect(sqlCalls).toHaveLength(0);
  });
});
