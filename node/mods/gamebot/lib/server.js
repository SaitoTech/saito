function nodeModules() {
  return {
    fs: eval('require')('fs'),
    path: eval('require')('path')
  };
}

function availableProviders() {
  const { fs, path } = nodeModules();
  const names = ['manual'];
  const dir = path.join(__dirname, 'ai/providers');
  if (fs.existsSync(dir)) {
    for (const file of fs.readdirSync(dir)) {
      if (/^[a-z0-9]+\.js$/.test(file)) {
        names.push(file.slice(0, -3));
      }
    }
  }
  return names;
}

function loadProvider(mod) {
  if (mod.provider && typeof mod.provider.cancel === 'function') {
    mod.provider.cancel();
  }
  mod.provider = null;
  const options = mod.gamebotOptions();
  const name = options.provider;
  if (options.enabled !== true || !name || name === 'manual' || !/^[a-z0-9]+$/.test(name)) {
    return;
  }
  try {
    const Provider = eval('require')('./ai/providers/' + name);
    mod.provider = new Provider(mod, options.providers[name] || {});
  } catch (err) {
    console.error(err);
  }
}

module.exports = { availableProviders, loadProvider };
