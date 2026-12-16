const DATABASE_NAME = 'league';
const MAX_LEAGUE_IDS = 100;
const MAX_PLAYER_KEYS = 100;
const MAX_LEAGUES = 1000;
const MAX_RANKING_ROWS = 10000;
const MAX_LEADERBOARD_ROWS = 1000;
const LEAGUE_ID_PATTERN = /^[A-Za-z0-9]{1,256}$/;

const LEAGUE_FIELDS = `id, game, name, admin, contact, status, description,
  welcome, ranking_algorithm, default_score, deleted`;
const PLAYER_FIELDS = `publickey, score, games_started, games_finished, games_won,
  games_tied, ts AS timestamp,
  CASE WHEN COALESCE(email, '') <> '' THEN 1 ELSE 0 END AS email_verified`;

class LeagueDatabase {
  constructor(app) {
    this.app = app;
  }

  async connection() {
    const storage = this.app?.storage;
    const filesystem = storage?.returnFileSystem?.();
    const storagePath = storage?.returnPath?.();
    const dataDir = storage?.database_dir ?? storage?.data_dir;
    if (
      this.app?.BROWSER ||
      typeof storage?.returnDatabaseByName !== 'function' ||
      !filesystem ||
      !storagePath ||
      !dataDir
    ) {
      throw new Error('League database is unavailable');
    }

    const filename = storagePath.join(dataDir, `${DATABASE_NAME}.sq3`);
    try {
      if (!filesystem.existsSync(filename) || !filesystem.statSync(filename).isFile()) {
        throw new Error('League database file is unavailable');
      }
    } catch (err) {
      throw new Error('League database file is unavailable');
    }

    const db = await storage.returnDatabaseByName(DATABASE_NAME);
    if (!db) {
      throw new Error('League database is unavailable');
    }
    return db;
  }

  async fetchPublicLeagues() {
    const db = await this.connection();
    return db.all(
      `SELECT ${LEAGUE_FIELDS}
         FROM leagues
        WHERE status = 'public' AND deleted = 0
        ORDER BY name ASC
        LIMIT ${MAX_LEAGUES}`
    );
  }

  async fetchSelectedLeagues(leagueIds) {
    const ids = this.validateLeagueIds(leagueIds, true);
    const db = await this.connection();
    if (ids.length === 0) {
      return db.all(
        `SELECT ${LEAGUE_FIELDS}
           FROM leagues
          WHERE status = 'public' AND deleted = 0
          ORDER BY name ASC
          LIMIT ${MAX_LEAGUES}`
      );
    }

    const params = {};
    const placeholders = ids.map((id, index) => {
      const key = `$league_id${index}`;
      params[key] = id;
      return key;
    });
    const dbRows = await db.all(
      `SELECT ${LEAGUE_FIELDS}
         FROM leagues
        WHERE deleted = 0 AND (status = 'public' OR id IN (${placeholders.join(', ')}))
        ORDER BY name ASC
        LIMIT ${MAX_LEAGUES}`,
      params
    );
    return dbRows;
  }

  async fetchRankings(leagueIds) {
    const ids = this.validateLeagueIds(leagueIds, false);
    const params = {};
    const placeholders = ids.map((id, index) => {
      const key = `$league_id${index}`;
      params[key] = id;
      return key;
    });
    const db = await this.connection();
    return db.all(
      `SELECT league_id, ${PLAYER_FIELDS}
         FROM players
        WHERE deleted = 0 AND games_finished > 0
          AND league_id IN (${placeholders.join(', ')})
        ORDER BY league_id ASC, score DESC, games_won DESC,
                 games_tied DESC, games_finished DESC
        LIMIT ${MAX_RANKING_ROWS}`,
      params
    );
  }

  async fetchLeaderboard(leagueId) {
    this.validateLeagueId(leagueId);
    const db = await this.connection();
    return db.all(
      `SELECT ${PLAYER_FIELDS}
         FROM players
        WHERE league_id = $league_id AND deleted = 0
        ORDER BY score DESC, games_won DESC, games_tied DESC, games_finished DESC
        LIMIT ${MAX_LEADERBOARD_ROWS}`,
      { $league_id: leagueId }
    );
  }

  async fetchLeaguePlayers(leagueId, publicKeys) {
    this.validateLeagueId(leagueId);
    if (
      !Array.isArray(publicKeys) ||
      publicKeys.length > MAX_PLAYER_KEYS ||
      publicKeys.some((key) => !this.isValidPublicKey(key))
    ) {
      throw new TypeError('Invalid League player identifiers');
    }
    const keys = [...new Set(publicKeys)];
    if (keys.length === 0) {
      return [];
    }

    const params = { $league_id: leagueId };
    const placeholders = keys.map((key, index) => {
      const placeholder = `$publickey${index}`;
      params[placeholder] = key;
      return placeholder;
    });
    const db = await this.connection();
    return db.all(
      `SELECT ${PLAYER_FIELDS}
         FROM players
        WHERE league_id = $league_id
          AND publickey IN (${placeholders.join(', ')})
          AND deleted = 0`,
      params
    );
  }

  validateLeagueIds(leagueIds, allowEmpty) {
    if (
      !Array.isArray(leagueIds) ||
      leagueIds.length > MAX_LEAGUE_IDS ||
      (!allowEmpty && leagueIds.length === 0) ||
      leagueIds.some((id) => !this.isValidLeagueId(id))
    ) {
      throw new TypeError('Invalid League identifiers');
    }
    return [...new Set(leagueIds)];
  }

  validateLeagueId(leagueId) {
    if (!this.isValidLeagueId(leagueId)) {
      throw new TypeError('Invalid League identifier');
    }
  }

  isValidLeagueId(leagueId) {
    return typeof leagueId === 'string' && LEAGUE_ID_PATTERN.test(leagueId);
  }

  isValidPublicKey(publicKey) {
    return (
      typeof publicKey === 'string' &&
      typeof this.app?.crypto?.isPublicKey === 'function' &&
      this.app.crypto.isPublicKey(publicKey)
    );
  }
}

LeagueDatabase.DATABASE_NAME = DATABASE_NAME;
LeagueDatabase.MAX_LEAGUE_IDS = MAX_LEAGUE_IDS;
LeagueDatabase.MAX_PLAYER_KEYS = MAX_PLAYER_KEYS;
LeagueDatabase.MAX_LEAGUES = MAX_LEAGUES;
LeagueDatabase.MAX_RANKING_ROWS = MAX_RANKING_ROWS;
LeagueDatabase.MAX_LEADERBOARD_ROWS = MAX_LEADERBOARD_ROWS;

module.exports = LeagueDatabase;
