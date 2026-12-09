export const STRICT_HARMONY_FS_STUB = `
  import fs from 'node:fs/promises';
  import fsSync from 'node:fs';
  import path from 'node:path';

  const OPEN_MODE_READ_ONLY = 0o0;
  const OPEN_MODE_WRITE_ONLY = 0o1;
  const OPEN_MODE_READ_WRITE = 0o2;
  const OPEN_MODE_CREATE = 0o100;
  const OPEN_MODE_TRUNC = 0o1000;
  const OPEN_MODE_APPEND = 0o2000;
  const OPEN_MODE_NONBLOCK = 0o4000;
  const OPEN_MODE_NOFOLLOW = 0o400000;

  function isUri(target) {
    return typeof target === 'string' && target.startsWith('file://');
  }

  function resolveUriToLocalPath(target) {
    if (typeof target !== 'string') return target;
    if (target.startsWith('file://docs/')) return target.slice('file://docs'.length);
    if (target.startsWith('file:///')) return target.slice('file://'.length);
    if (target.startsWith('file://')) return target.slice(7);
    return target;
  }

  function mapHarmonyFsError(err) {
    if (!err || typeof err !== 'object') return err;
    const codeMap = {
      ENOENT: 13900002,
      EACCES: 13900013,
      EEXIST: 13900015,
      EISDIR: 13900019,
      ENOSPC: 13900025,
      ENOTEMPTY: 13900034,
      ELOOP: 13900036,
    };
    const mapped = codeMap[err.code];
    if (mapped !== undefined) {
      const wrapped = new Error(err.message);
      wrapped.code = mapped;
      return wrapped;
    }
    return err;
  }

  function makeStatResult(st) {
    return {
      size: st.size,
      mtimeNs: BigInt(Math.floor(st.mtimeMs * 1e6)),
      ino: BigInt(st.ino || 1),
      isFile: () => st.isFile(),
      isDirectory: () => st.isDirectory(),
      isSymbolicLink: () => (typeof st.isSymbolicLink === 'function' ? st.isSymbolicLink() : false),
    };
  }

  function openModeString(flags) {
    const access = flags & 0o3;
    const create = (flags & OPEN_MODE_CREATE) !== 0;
    const trunc = (flags & OPEN_MODE_TRUNC) !== 0;
    const append = (flags & OPEN_MODE_APPEND) !== 0;
    if (access === OPEN_MODE_READ_ONLY) return 'r';
    if (append) {
      if (access === OPEN_MODE_WRITE_ONLY) return create ? 'a' : 'ax';
      return create ? 'a+' : 'r+';
    }
    if (trunc && create) {
      return access === OPEN_MODE_WRITE_ONLY ? 'w' : 'w+';
    }
    if (create) {
      return access === OPEN_MODE_WRITE_ONLY ? 'w' : 'w+';
    }
    if (trunc) {
      return access === OPEN_MODE_WRITE_ONLY ? 'w' : 'w+';
    }
    return access === OPEN_MODE_WRITE_ONLY ? 'r+' : 'r+';
  }

  let tempSeq = 0;

  export default {
    OpenMode: {
      READ_ONLY: OPEN_MODE_READ_ONLY,
      WRITE_ONLY: OPEN_MODE_WRITE_ONLY,
      READ_WRITE: OPEN_MODE_READ_WRITE,
      CREATE: OPEN_MODE_CREATE,
      TRUNC: OPEN_MODE_TRUNC,
      APPEND: OPEN_MODE_APPEND,
      NONBLOCK: OPEN_MODE_NONBLOCK,
      NOFOLLOW: OPEN_MODE_NOFOLLOW,
    },
    AtomicFile: class {
      constructor(filePath) {
        if (isUri(filePath)) {
          const err = new Error('AtomicFile requires a sandbox path, not a file:// URI: ' + filePath);
          err.code = 13900002;
          throw err;
        }
        this.filePath = filePath;
        this.tempPath = filePath + '.atomic-tmp-' + (++tempSeq);
        this.stagedBytes = undefined;
      }
      startWrite() {
        const self = this;
        let errorHandler = undefined;
        return {
          bytesWritten: 0,
          on(ev, cb) {
            if (ev === 'error' && typeof cb === 'function') errorHandler = cb;
          },
          end(raw, _enc, cb) {
            try {
              const parent = path.dirname(self.filePath);
              if (!fsSync.existsSync(parent)) {
                const err = new Error('ENOENT: parent directory does not exist for AtomicFile: ' + parent);
                err.code = 13900002;
                throw err;
              }
              let bytes;
              if (raw === undefined) {
                bytes = Buffer.alloc(0);
              } else if (raw instanceof Uint8Array) {
                bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
              } else if (raw instanceof ArrayBuffer) {
                bytes = Buffer.from(raw);
              } else {
                bytes = Buffer.from(String(raw), 'utf8');
              }
              self.stagedBytes = bytes;
              fsSync.writeFileSync(self.tempPath, bytes);
              const fh = fsSync.openSync(self.tempPath, 'r+');
              try { fsSync.fsyncSync(fh); } finally { fsSync.closeSync(fh); }
              this.bytesWritten = bytes.byteLength;
              if (typeof cb === 'function') cb();
            } catch (err) {
              if (typeof errorHandler === 'function') errorHandler(err);
              else throw err;
            }
          },
        };
      }
      finishWrite() {
        try {
          if (!fsSync.existsSync(this.tempPath)) {
            const err = new Error('ENOENT: missing staged temp file for AtomicFile.finishWrite');
            err.code = 13900002;
            throw err;
          }
          fsSync.renameSync(this.tempPath, this.filePath);
        } catch (err) {
          throw mapHarmonyFsError(err);
        }
      }
      failWrite() {
        try {
          if (fsSync.existsSync(this.tempPath)) fsSync.unlinkSync(this.tempPath);
        } catch (err) {
          if (err?.code !== 'ENOENT') throw err;
        }
      }
    },
    async access(target) {
      if (isUri(target)) return false;
      try { await fs.access(target); return true; } catch (_) { return false; }
    },
    async mkdir(target, recursive = false) {
      if (isUri(target)) {
        const err = new Error('ENOENT: file:// URI rejected by mkdir');
        err.code = 13900002;
        throw err;
      }
      try {
        if (recursive === true) {
          await fs.mkdir(target, { recursive: true });
          return;
        }
        await fs.mkdir(target, { recursive: false });
      } catch (err) {
        throw mapHarmonyFsError(err);
      }
    },
    async mkdtemp(prefix) {
      if (typeof prefix !== 'string' || isUri(prefix)) {
        const err = new Error('ENOENT: mkdtemp rejects file:// URI');
        err.code = 13900002;
        throw err;
      }
      const cleanPrefix = prefix.endsWith('XXXXXX') ? prefix.slice(0, -6) : prefix;
      try {
        await fs.access(path.dirname(cleanPrefix));
        return await fs.mkdtemp(cleanPrefix);
      } catch (err) {
        throw mapHarmonyFsError(err);
      }
    },
    async listFile(target) {
      if (isUri(target)) {
        const err = new Error('ENOENT: file:// URI rejected by listFile');
        err.code = 13900002;
        throw err;
      }
      try { return await fs.readdir(target); } catch (err) { throw mapHarmonyFsError(err); }
    },
    async lstat(target) {
      if (typeof target === 'string' && isUri(target)) {
        const err = new Error('ENOENT: lstat rejects file:// URI: ' + target);
        err.code = 13900002;
        throw err;
      }
      try {
        return makeStatResult(await fs.lstat(target));
      } catch (err) {
        throw mapHarmonyFsError(err);
      }
    },
    async stat(target) {
      if (target !== null && typeof target === 'object') {
        if (target.isDir && typeof target.dirPath === 'string') {
          try { return makeStatResult(await fs.stat(target.dirPath)); } catch (err) { throw mapHarmonyFsError(err); }
        }
        if (typeof target.stat === 'function') {
          try { return makeStatResult(await target.stat()); } catch (err) { throw mapHarmonyFsError(err); }
        }
      }
      if (typeof target === 'string' && isUri(target)) {
        const err = new Error('ENOENT: stat(uri) fails on file:// grant URIs in HarmonyOS; open(uri) then stat(file.fd) instead: ' + target);
        err.code = 13900002;
        throw err;
      }
      try {
        return makeStatResult(await fs.stat(target));
      } catch (err) {
        throw mapHarmonyFsError(err);
      }
    },
    async readText(target) {
      if (isUri(target)) {
        const err = new Error('ENOENT: readText rejects file:// URI: ' + target);
        err.code = 13900002;
        throw err;
      }
      try { return await fs.readFile(target, 'utf8'); } catch (err) { throw mapHarmonyFsError(err); }
    },
    async open(target, flags = 0) {
      const localPath = resolveUriToLocalPath(target);
      const access = flags & 0o3;
      const create = (flags & OPEN_MODE_CREATE) !== 0;
      const nofollow = (flags & OPEN_MODE_NOFOLLOW) !== 0;
      try {
        if (nofollow) {
          try {
            const lst = await fs.lstat(localPath);
            if (lst.isSymbolicLink()) {
              const err = new Error('ELOOP: symlink rejected by O_NOFOLLOW');
              err.code = 'ELOOP';
              throw err;
            }
          } catch (lerr) {
            if (lerr?.code !== 'ENOENT') throw lerr;
          }
        }
        if (access === OPEN_MODE_READ_ONLY && !create) {
          const st = await fs.stat(localPath);
          if (st.isDirectory()) {
            return { fd: { isDir: true, dirPath: localPath }, target: localPath };
          }
          const fh = await fs.open(localPath, 'r');
          return { fd: fh, target: localPath };
        }
        const parent = path.dirname(localPath);
        await fs.access(parent);
        const mode = openModeString(flags);
        const fh = await fs.open(localPath, mode);
        return { fd: fh, target: localPath };
      } catch (err) {
        throw mapHarmonyFsError(err);
      }
    },
    async read(fd, buf, options) {
      const targetBuf = Buffer.from(buf);
      const offset = typeof options?.offset === 'number' ? options.offset : null;
      const length = typeof options?.length === 'number'
        ? Math.min(options.length, targetBuf.byteLength)
        : targetBuf.byteLength;
      const res = await fd.read(targetBuf, 0, length, offset);
      return res.bytesRead;
    },
    async write(fd, buf, options) {
      const u8 = buf instanceof Uint8Array
        ? buf
        : typeof buf === 'string'
          ? new globalThis.TextEncoder().encode(buf)
          : new Uint8Array(buf);
      const offset = typeof options?.offset === 'number' ? options.offset : null;
      const length = typeof options?.length === 'number'
        ? Math.min(options.length, u8.byteLength)
        : u8.byteLength;
      const res = await fd.write(u8, 0, length, offset);
      return res.bytesWritten;
    },
    async fsync(fd) {
      if (fd && !fd.isDir && typeof fd.sync === 'function') await fd.sync();
    },
    async close(file) {
      const fh = file?.fd ?? file;
      if (fh && !fh.isDir && typeof fh.close === 'function') await fh.close();
    },
    async moveFile(from, to) {
      if (isUri(from) || isUri(to)) {
        const err = new Error('ENOENT: moveFile rejects file:// URI');
        err.code = 13900002;
        throw err;
      }
      try {
        await fs.access(path.dirname(to));
        await fs.rename(from, to);
      } catch (err) {
        throw mapHarmonyFsError(err);
      }
    },
    async unlink(target) {
      if (isUri(target)) {
        const err = new Error('ENOENT: unlink rejects file:// URI');
        err.code = 13900002;
        throw err;
      }
      try { await fs.unlink(target); } catch (err) { throw mapHarmonyFsError(err); }
    },
    async rename(from, to) {
      if (isUri(from) || isUri(to)) {
        const err = new Error('ENOENT: rename rejects file:// URI');
        err.code = 13900002;
        throw err;
      }
      try {
        await fs.access(path.dirname(to));
        await fs.rename(from, to);
      } catch (err) {
        throw mapHarmonyFsError(err);
      }
    },
    async rmdir(target) {
      if (isUri(target)) {
        const err = new Error('ENOENT: rmdir rejects file:// URI');
        err.code = 13900002;
        throw err;
      }
      try { await fs.rmdir(target); } catch (err) { throw mapHarmonyFsError(err); }
    },
  };
`;

export const ATOMIC_FILE_FS_STUB = STRICT_HARMONY_FS_STUB;
