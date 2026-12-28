function nodeModules() {
  // This file sits under mods/, so the lite-client context parses it.
  // Static node: imports break that compile. The browser never calls submit.
  return {
    spawn: eval('require')('child_process').spawn,
    fs: eval('require')('fs/promises'),
    os: eval('require')('os'),
    path: eval('require')('path')
  };
}

class CodexProvider {
  constructor(mod, config = {}) {
    this.mod = mod;
    this.executable = String(config.executable || 'codex');
    this.model = String(config.model || '').trim();
    const timeout = Number(config.timeout);
    this.timeout = Number.isSafeInteger(timeout) && timeout >= 1000 ? timeout : 120000;
  }

  cancel() {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode != null || child.signalCode != null) {
      return;
    }
    try {
      if (process.platform !== 'win32' && child.pid) {
        process.kill(-child.pid, 'SIGKILL');
      } else {
        child.kill('SIGKILL');
      }
    } catch (err) {}
  }

  async submit(context) {
    const { spawn, fs, os, path } = nodeModules();
    this.spawn = spawn;
    this.cancel();
    const prompt = JSON.stringify(context);
    console.log('GameBot Codex request');
    console.log(prompt);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'saito-gamebot-'));
    const output = path.join(directory, 'answer.txt');
    const args = [
      'exec',
      '--ephemeral',
      '--sandbox',
      'read-only',
      '--skip-git-repo-check',
      '-c',
      'approval_policy="never"',
      '-c',
      'features.shell_tool=false',
      '--output-last-message',
      output
    ];
    if (this.model) {
      args.push('--model', this.model);
    }
    args.push('-');

    try {
      await new Promise((resolve, reject) => {
        const child = this.spawn(this.executable, args, {
          cwd: directory,
          shell: false,
          stdio: ['pipe', 'ignore', 'pipe'],
          detached: process.platform !== 'win32'
        });
        this.child = child;
        let settled = false;
        let stderr = '';
        const finish = (error) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          if (this.child === child) {
            this.child = null;
          }
          if (error) {
            reject(error);
            return;
          }
          resolve();
        };
        const stop = (error) => {
          try {
            if (process.platform !== 'win32' && child.pid) {
              process.kill(-child.pid, 'SIGKILL');
            } else {
              child.kill('SIGKILL');
            }
          } catch (err) {}
          finish(error);
        };
        const timer = setTimeout(() => {
          stop(new Error('Codex timed out'));
        }, this.timeout);
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
          if (stderr.length > 4000) {
            stderr = stderr.slice(-4000);
          }
        });
        child.stdin.on('error', () => {});
        child.on('error', (error) => {
          finish(new Error('Cannot run Codex executable ' + this.executable + ' (' + (error.code || error.message) + ')'));
        });
        child.on('close', (code) => {
          if (code !== 0) {
            finish(new Error('Codex exited ' + code + (stderr.trim() ? ': ' + stderr.trim() : '')));
            return;
          }
          finish();
        });
        child.stdin.end(prompt);
      });
      let stat;
      try {
        stat = await fs.stat(output);
      } catch (err) {
        throw new Error('Codex did not write a response');
      }
      if (!stat.isFile() || stat.size === 0) {
        throw new Error('Codex did not write a response');
      }
      if (stat.size > 256 * 1024) {
        throw new Error('Codex response exceeds the size limit');
      }
      return await fs.readFile(output, 'utf8');
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
}

module.exports = CodexProvider;
