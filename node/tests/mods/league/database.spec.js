const LeagueDatabase = require('../../../mods/league/lib/database');
const path = require('path');

describe('LeagueDatabase peer reads', () => {
  let calls;
  let app;
  let database;

  beforeEach(() => {
    calls = [];
    app = {
      BROWSER: 0,
      crypto: { isPublicKey: (key) => typeof key === 'string' && /^pk:[a-z-]+$/.test(key) },
      storage: {
        data_dir: '/isolated-data',
        returnPath: () => path,
        returnFileSystem: () => ({
          existsSync: () => true,
          statSync: () => ({ isFile: () => true })
        }),
        returnDatabaseByName: jest.fn(async (name) => {
          expect(name).toBe('league');
          return {
            all: async (sql, params = {}) => {
              calls.push({ sql, params });
              if (sql.includes('FROM leagues')) {
                return [{ id: 'abc123', name: 'League' }];
              }
              return [
                {
                  league_id: 'abc123',
                  publickey: 'player-key',
                  score: 10,
                  email_verified: 1
                }
              ];
            }
          };
        })
      }
    };
    database = new LeagueDatabase(app);
  });

  test('uses fixed projections and excludes player email values', async () => {
    await database.fetchPublicLeagues();
    await database.fetchLeaderboard('abc123');

    expect(calls).toHaveLength(2);
    expect(calls[0].sql).toContain('FROM leagues');
    expect(calls[0].sql).not.toContain('SELECT *');
    expect(calls[1].sql).toContain('FROM players');
    expect(calls[1].sql).not.toContain('SELECT *');
    expect(calls[1].sql).not.toMatch(/select[^\n]*email[,\s]/i);
    expect(calls[1].sql).toContain('email_verified');
    expect(calls[1].sql).toContain('LIMIT 1000');
  });

  test('binds selected IDs and deduplicates them', async () => {
    await database.fetchSelectedLeagues(['abc123', 'abc123', 'xyz789']);

    expect(calls[0].sql).toContain('id IN ($league_id0, $league_id1)');
    expect(calls[0].params).toEqual({ $league_id0: 'abc123', $league_id1: 'xyz789' });
    expect(calls[0].sql).not.toContain('abc123');
  });

  test('bounds identifiers and rejects malformed or oversized inputs', async () => {
    await expect(database.fetchSelectedLeagues(['abc123 OR 1=1'])).rejects.toThrow(TypeError);
    await expect(
      database.fetchSelectedLeagues(Array(LeagueDatabase.MAX_LEAGUE_IDS + 1).fill('abc123'))
    ).rejects.toThrow(TypeError);
    await expect(database.fetchRankings([])).rejects.toThrow(TypeError);
    await expect(database.fetchLeaderboard('../elsewhere')).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });

  test('uses fixed ranking order and a fixed result cap', async () => {
    await database.fetchRankings(['abc123']);

    expect(calls[0].sql).toContain('ORDER BY league_id ASC, score DESC');
    expect(calls[0].sql).toContain('LIMIT 10000');
    expect(calls[0].params).toEqual({ $league_id0: 'abc123' });
  });

  test('binds transaction-supplied player keys and omits email values', async () => {
    await database.fetchLeaguePlayers('abc123', ['pk:player-a', 'pk:player-a', 'pk:player-b']);

    expect(calls[0].sql).toContain('publickey IN ($publickey0, $publickey1)');
    expect(calls[0].sql).not.toContain('pk:player-a');
    expect(calls[0].params).toEqual({
      $league_id: 'abc123',
      $publickey0: 'pk:player-a',
      $publickey1: 'pk:player-b'
    });
    expect(calls[0].sql).not.toMatch(/SELECT\s+[^\n]*email[,\s]/i);
  });

  test('rejects malformed or excessive transaction-supplied player keys', async () => {
    await expect(database.fetchLeaguePlayers('abc123', ["pk:x' OR 1=1 --"])).rejects.toThrow(TypeError);
    await expect(
      database.fetchLeaguePlayers('abc123', Array(LeagueDatabase.MAX_PLAYER_KEYS + 1).fill('pk:x'))
    ).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });

  test('does not open or create the database when its fixed file is missing', async () => {
    app.storage.returnFileSystem = () => ({
      existsSync: () => false,
      statSync: () => ({ isFile: () => false })
    });

    await expect(database.fetchPublicLeagues()).rejects.toThrow(/unavailable/);
    expect(app.storage.returnDatabaseByName).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });
});
