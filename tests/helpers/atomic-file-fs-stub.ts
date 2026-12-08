export const ATOMIC_FILE_FS_STUB = `
  import fs from 'node:fs/promises';
  import fsSync from 'node:fs';
  import path from 'node:path';
  function norm(p) { return typeof p === 'string' && p.startsWith('file://') ? p.slice(7) : p; }
  function enoent(err) {
    if (err && err.code === 'ENOENT') {
      const e = new Error(err.message);
      e.code = 13900002;
      return e;
    }
    return err;
  }
  export default {
    OpenMode: { READ_ONLY: 0, CREATE: 1, READ_WRITE: 2, TRUNC: 4 },
    AtomicFile: class {
      constructor(filePath) { this.filePath = norm(filePath); this.buf = ''; }
      startWrite() {
        const self = this;
        return {
          bytesWritten: 0,
          on() {},
          end(raw, _enc, cb) {
            self.buf = raw === undefined ? '' : String(raw);
            this.bytesWritten = Buffer.byteLength(self.buf);
            cb();
          },
        };
      }
      finishWrite() {
        fsSync.mkdirSync(path.dirname(this.filePath), { recursive: true });
        fsSync.writeFileSync(this.filePath, this.buf, 'utf8');
      }
      failWrite() {}
    },
    async access(target) {
      try { await fs.access(norm(target)); return true; } catch (_) { return false; }
    },
    async mkdir(target) { await fs.mkdir(norm(target), { recursive: true }); },
    async listFile(target) {
      try { return await fs.readdir(norm(target)); } catch (err) { throw enoent(err); }
    },
    async stat(target) {
      try {
        const st = await fs.stat(norm(target));
        return {
          size: st.size,
          mtimeNs: BigInt(Math.floor(st.mtimeMs * 1e6)),
          ino: BigInt(st.ino || 1),
          isFile: () => st.isFile(),
          isDirectory: () => st.isDirectory(),
        };
      } catch (err) { throw enoent(err); }
    },
    async readText(target) {
      try { return await fs.readFile(norm(target), 'utf8'); } catch (err) { throw enoent(err); }
    },
    async open(target, flags = 0) {
      const p = norm(target);
      if (flags === 0) {
        try {
          const st = await fs.stat(p);
          if (st.isDirectory()) return { fd: { isDir: true }, target: p };
          const fh = await fs.open(p, 'r');
          return { fd: fh, target: p };
        } catch (err) { throw enoent(err); }
      }
      await fs.mkdir(path.dirname(p), { recursive: true });
      const mode = (flags & 1) !== 0 || (flags & 4) !== 0 ? 'w+' : 'r+';
      const fh = await fs.open(p, mode);
      return { fd: fh, target: p };
    },
    async read(fd, buf) {
      const res = await fd.read(Buffer.from(buf), 0, buf.byteLength, null);
      return res.bytesRead;
    },
    async write(fd, buf) {
      const u8 = new Uint8Array(buf);
      const res = await fd.write(u8, 0, u8.byteLength, null);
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
      await fs.mkdir(path.dirname(norm(to)), { recursive: true });
      await fs.rename(norm(from), norm(to));
    },
    async unlink(target) {
      try { await fs.unlink(norm(target)); } catch (err) { throw enoent(err); }
    },
    async rename(from, to) {
      try { await fs.rename(norm(from), norm(to)); } catch (err) { throw enoent(err); }
    },
  };
`;
