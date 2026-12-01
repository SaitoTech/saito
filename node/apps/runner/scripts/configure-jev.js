// Select an existing wallet explicitly so a typo cannot start a new identity.
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('../lib/config');

function configureJev(directory, wallet) {
  if (!wallet || !path.isAbsolute(wallet)) throw Error('Pass the absolute path to the existing runner wallet directory');
  const dataDir = fs.realpathSync(wallet);
  const options = JSON.parse(fs.readFileSync(path.join(dataDir, 'options.json'), 'utf8'));
  if (!options.wallet?.privateKey) throw Error('The selected directory has no runner wallet');
  // The wallet shipped in 57135c9076ce has a publicly exposed signing key.
  const fingerprint = require('node:crypto').createHash('sha256')
    .update(options.wallet.privateKey.toLowerCase()).digest('hex');
  if (fingerprint === '7fe0d180d2512c342494bb352072f304b50831c189bea237993b8060dcf885af') throw Error('This wallet was published in Git. Select a different wallet.');
  const profile = require('../config-src/daemon-jev.example.json');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const target = path.join(directory, 'daemon-jev.json');
  if (fs.existsSync(target)) {
    const config = loadConfig(target);
    if (config.dataDir !== dataDir || config.chatProvider ||
        JSON.stringify(config.daemon.games) !== JSON.stringify(profile.daemon.games) ||
        profile.daemon.games.some(game => config.gameProviders?.[game]?.type !== 'jev')) {
      throw Error('Existing daemon-jev.json selects different settings. Review it before starting.');
    }
  } else {
    fs.writeFileSync(target, JSON.stringify({ ...profile, dataDir }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  console.log(target);
}

try {
  configureJev(path.resolve(__dirname, '../config'), process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
