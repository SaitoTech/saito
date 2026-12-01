const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const defaultData = path.resolve(__dirname, '../../../data');
const networkName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;

function settingsPath(dataDirectory = defaultData) {
  return path.join(dataDirectory, 'scan-private', 'postgres.json');
}

async function savedSettings(dataDirectory) {
  try {
    return JSON.parse(await fs.readFile(settingsPath(dataDirectory), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new Error('Cannot read the saved SaitoScan database settings.');
  }
}

function endpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a PostgreSQL URL with a database name.');
  }
  const params = url.searchParams;
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    [...params.keys()].some(
      (k) => !['host', 'port', 'sslmode'].includes(k) || params.getAll(k).length !== 1
    )
  )
    throw new Error('Use separate login fields. URL options support host, port and sslmode.');
  const socket = params.get('host');
  const host = socket || url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(params.get('port') || url.port || 5432);
  const sslmode = params.get('sslmode') || 'disable';
  let database;
  try {
    database = decodeURIComponent(url.pathname.slice(1));
  } catch {}
  if (
    !host ||
    (socket && (url.hostname || !path.isAbsolute(socket))) ||
    !database ||
    database.includes('/') ||
    database.includes('\0') ||
    (params.has('port') && url.port) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !['disable', 'require', 'verify-full'].includes(sslmode)
  )
    throw new Error('Check the database name, host, port and TLS mode in the PostgreSQL URL.');
  return {
    host,
    port,
    database,
    ssl: sslmode === 'disable' ? false : { rejectUnauthorized: true }
  };
}

function connectionParams(settings) {
  const password = settings.password;
  return { ...endpoint(settings.url), user: settings.username, password: async () => password };
}

// Present only editable fields. Environment URLs may contain credentials or file options.
function environmentSettings(options = {}) {
  const network = process.env.SAITOSCAN_NETWORK || options.scan?.network || '';
  const fallback = { url: '', username: '', network, password: '' };
  try {
    let url, user, password;
    if (process.env.SAITOSCAN_DATABASE_URL) {
      url = new URL(process.env.SAITOSCAN_DATABASE_URL);
      user = decodeURIComponent(url.username) || url.searchParams.get('user');
      password = decodeURIComponent(url.password) || url.searchParams.get('password');
      url.username = '';
      url.password = '';
      url.searchParams.delete('user');
      url.searchParams.delete('password');
    } else {
      if (!process.env.PGDATABASE) return fallback;
      url = new URL('postgresql:///');
      url.pathname = '/' + encodeURIComponent(process.env.PGDATABASE);
      const host = process.env.PGHOST || 'localhost';
      if (host.startsWith('/')) url.searchParams.set('host', host);
      else url.hostname = host;
      if (process.env.PGPORT) url.searchParams.set('port', process.env.PGPORT);
      if (process.env.PGSSLMODE) url.searchParams.set('sslmode', process.env.PGSSLMODE);
    }
    endpoint(url.href);
    return {
      url: url.href,
      username: user || process.env.PGUSER || process.env.USER || '',
      password: password || process.env.PGPASSWORD || '',
      network
    };
  } catch {
    return fallback;
  }
}

function publicSettings(settings, source) {
  return {
    url: settings.url,
    username: settings.username,
    network: settings.network,
    hasPassword: Boolean(settings.password),
    source
  };
}

async function adminSettings(app) {
  const saved = await savedSettings(app.storage.data_dir);
  return publicSettings(saved || environmentSettings(app.options), saved ? 'Admin' : 'environment');
}

async function updateSettings(app, data, save) {
  const current = (await savedSettings(app.storage.data_dir)) || environmentSettings(app.options);
  const { url, username, network, password, clearPassword } = data;
  if (
    typeof url !== 'string' ||
    url.length > 2048 ||
    typeof username !== 'string' ||
    !username.trim() ||
    username.length > 128 ||
    typeof network !== 'string' ||
    !networkName.test(network) ||
    typeof password !== 'string' ||
    password.length > 4096 ||
    typeof clearPassword !== 'boolean' ||
    (clearPassword && password)
  )
    throw new Error('Check the URL, username, password selection and network name.');
  const target = endpoint(url);
  const sameLogin =
    current.url &&
    username === current.username &&
    JSON.stringify(endpoint(current.url)) === JSON.stringify(target);
  const next = {
    url: url.trim(),
    username,
    network,
    password: clearPassword ? '' : password || (sameLogin ? current.password : '')
  };
  const client = new Client({
    ...connectionParams(next),
    application_name: 'saitoscan-admin',
    connectionTimeoutMillis: 5000,
    query_timeout: 5000
  });
  try {
    await client.connect();
    await client.query('SELECT 1');
  } catch {
    throw new Error('PostgreSQL connection failed. Check the URL, login and TLS settings.');
  } finally {
    await client.end().catch(() => {});
  }
  if (!save) return { tested: true };
  const filename = settingsPath(app.storage.data_dir);
  await fs.mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  const tmp = filename + '.' + randomUUID();
  try {
    await fs.writeFile(tmp, JSON.stringify(next) + '\n', { mode: 0o600, flag: 'wx', flush: true });
    await fs.rename(tmp, filename);
    const directory = await fs.open(path.dirname(filename), 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } finally {
    await fs.rm(tmp, { force: true });
  }
  return publicSettings(next, 'Admin');
}

module.exports = { savedSettings, connectionParams, adminSettings, updateSettings, networkName };
