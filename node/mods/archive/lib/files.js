const path = require('path');

// Saito transaction signatures are 64-byte secp256k1 signatures serialized as
// 128 hexadecimal characters. Keep archive identifiers narrower than paths.
const SIGNATURE_RE = /^[a-f0-9]{128}$/i;

function archiveDirectoryPath(directory) {
  if (typeof directory !== 'string' || directory.length === 0) {
    throw new TypeError('Archive directory is not configured');
  }
  return path.resolve(directory);
}

function resolveArchiveFilePath(directory, signature, fs = null) {
  assertSignature(signature);
  const root = archiveDirectoryPath(directory);
  const destination = path.resolve(root, signature);
  const relative = path.relative(root, destination);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
    throw new TypeError('Archive file path escapes archive directory');
  }

  // Reject an archive directory replaced by a symlink. Parent path aliases
  // such as macOS /var -> /private/var are normal and are not security issues.
  if (fs) {
    try {
      const stat = fs.lstatSync(root);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new TypeError('Archive directory must not be a symlink');
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  return destination;
}

function assertSignature(signature) {
  if (typeof signature !== 'string' || !SIGNATURE_RE.test(signature)) {
    throw new TypeError('Invalid archive transaction signature');
  }
}

function assertRegularArchiveFile(fs, filename) {
  try {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new TypeError('Archive entry is not a regular file');
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

class Files {
  constructor(directory) {
    this.directory = directory;
  }

  assertSignature(signature) {
    assertSignature(signature);
  }

  write(fs, signature, contents, nonce) {
    const filename = resolveArchiveFilePath(this.directory, signature, fs);
    assertRegularArchiveFile(fs, filename);

    const noFollow = fs.constants.O_NOFOLLOW;
    if (typeof noFollow !== 'number') {
      throw new Error('Filesystem does not support no-follow archive writes');
    }

    const temporary = path.join(
      path.dirname(filename),
      `.${signature}.${process.pid}.${nonce}.tmp`
    );
    let fd;
    try {
      fd = fs.openSync(
        temporary,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow,
        0o600
      );
      if (!fs.fstatSync(fd).isFile()) {
        throw new TypeError('Archive temporary file is not regular');
      }
      fs.writeFileSync(fd, contents);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      // Rename replaces a destination directory entry without following a
      // final-component symlink or modifying a hard-linked old inode.
      fs.renameSync(temporary, filename);
    } catch (err) {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch (_) {}
        fd = undefined;
      }
      try {
        fs.unlinkSync(temporary);
      } catch (_) {
        // The temporary file may not have been created or may already be renamed.
      }
      throw err;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  read(fs, signature) {
    const filename = resolveArchiveFilePath(this.directory, signature, fs);
    let fd;
    try {
      const noFollow = fs.constants.O_NOFOLLOW;
      if (typeof noFollow !== 'number') {
        throw new Error('Filesystem does not support no-follow archive reads');
      }
      fd = fs.openSync(filename, fs.constants.O_RDONLY | noFollow);
      if (!fs.fstatSync(fd).isFile()) {
        throw new TypeError('Archive entry is not a regular file');
      }
      return fs.readFileSync(fd, { encoding: 'UTF-8' });
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  delete(fs, signature) {
    const filename = resolveArchiveFilePath(this.directory, signature, fs);
    try {
      const stat = fs.lstatSync(filename);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new TypeError('Archive entry is not a regular file');
      }
      // unlink removes the directory entry itself; it never follows a symlink.
      fs.unlinkSync(filename);
      return true;
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
  }
}

module.exports = Files;
