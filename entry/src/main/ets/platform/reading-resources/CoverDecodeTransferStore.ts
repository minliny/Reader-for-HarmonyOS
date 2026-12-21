import fileIo from '@ohos.file.fs';

/** Bytes read back from a previously published, fully verified decoded cover. */
export interface CoverDecodeStoredBytes {
  readonly transferId: string;
  readonly fileUri: string;
  readonly bytes: Uint8Array;
}

interface CoverDecodeRecord {
  transferId: string;
  fileUri: string;
  filePath: string;
  bytes: number;
}

/** Summary of a bounded orphan cleanup pass over `reader-cover-decode-v1`. */
export interface CoverDecodeCleanupResult {
  readonly removed: number;
  readonly retained: number;
  readonly failed: number;
}

const MAX_RECORDS = 16;
const CHUNK = 1024 * 1024;
const NO_ENTRY = 13900002;
const ORPHAN_FILE_PATTERN = /^(?:cover-(?:[a-z0-9]+-[a-z0-9]+-)?\d+\.bin|\.cover-tmp-(?:[a-z0-9]+-[a-z0-9]+-)?\d+)$/;

function createStoreInstanceToken(): string {
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 0x100000000).toString(36)}`;
}

function isMissingFile(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const failure = error as Error & { code?: number | string };
  return failure.code === NO_ENTRY || failure.code === 'ENOENT' || failure.message === 'ENOENT';
}

async function statIfPresent(path: string): Promise<fileIo.Stat | undefined> {
  try {
    return await fileIo.stat(path);
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}

async function unlinkIfPresent(path: string): Promise<void> {
  try {
    await fileIo.unlink(path);
  } catch (error) {
    if (!isMissingFile(error) && await statIfPresent(path) !== undefined) throw error;
  }
}

async function ensureDirectory(path: string): Promise<void> {
  try {
    await fileIo.mkdir(path, true);
  } catch (error) {
    if ((await statIfPresent(path))?.isDirectory() !== true) throw error;
  }
}

/**
 * Owns the Host-side storage for decoded cover bytes produced by
 * `cover.decode.transfer` stage 2. A file becomes visible only after the
 * complete byte stream is written, fsynced and atomically renamed.
 */
export class CoverDecodeTransferStore {
  private readonly instanceToken: string = createStoreInstanceToken();
  private directory: string = '';
  private sequence: number = 0;
  private records: Map<string, CoverDecodeRecord> = new Map<string, CoverDecodeRecord>();
  private activePaths: Set<string> = new Set<string>();

  configure(directory: string): void {
    const trimmed = directory.trim();
    if (trimmed.length === 0) throw new Error('COVER_DECODE_STORE_DIRECTORY');
    const next = `${trimmed.replace(/\/+$/, '')}/reader-cover-decode-v1`;
    if (this.directory === next) return;
    this.releaseAll();
    this.directory = next;
  }

  isConfigured(): boolean {
    return this.directory.length > 0;
  }

  async publish(transferId: string, bytes: Uint8Array, current: () => boolean): Promise<{ fileUri: string; bytes: number }> {
    if (this.directory.length === 0) throw new Error('COVER_DECODE_STORE_UNAVAILABLE');
    if (transferId.trim().length === 0 || transferId.length > 128) throw new Error('COVER_DECODE_IDENTITY');
    if (bytes.length < 1) throw new Error('COVER_DECODE_OUTPUT_BUDGET');
    if (!current()) throw new Error('COVER_DECODE_CANCELLED');
    const directory = this.directory;
    const serial = ++this.sequence;
    const path = `${directory}/cover-${this.instanceToken}-${serial}.bin`;
    const temporary = `${directory}/.cover-tmp-${this.instanceToken}-${serial}`;
    this.activePaths.add(temporary);
    this.activePaths.add(path);
    try {
      await ensureDirectory(directory);
      await this.writeAtomic(path, temporary, bytes, current);
      if (!current() || this.directory !== directory) {
        await unlinkIfPresent(path).catch((): void => { /* Cancelled cover bytes are disposable. */ });
        throw new Error('COVER_DECODE_CANCELLED');
      }
      const previous = this.records.get(transferId);
      if (previous !== undefined) this.records.delete(transferId);
      const record: CoverDecodeRecord = { transferId, fileUri: `file://${path}`, filePath: path, bytes: bytes.length };
      this.records.set(transferId, record);
      if (previous !== undefined) {
        await unlinkIfPresent(previous.filePath).catch((): void => { /* Replaced cover bytes are disposable. */ });
      }
      this.trim();
      return { fileUri: record.fileUri, bytes: record.bytes };
    } finally {
      this.activePaths.delete(temporary);
      this.activePaths.delete(path);
    }
  }

  private async writeAtomic(path: string, temporary: string, bytes: Uint8Array, current: () => boolean): Promise<void> {
    try {
      const file = await fileIo.open(temporary,
        fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
      try {
        const scratch = new Uint8Array(Math.min(CHUNK, bytes.length));
        for (let offset = 0; offset < bytes.length;) {
          if (!current()) throw new Error('COVER_DECODE_CANCELLED');
          const length = Math.min(scratch.length, bytes.length - offset);
          scratch.set(bytes.subarray(offset, offset + length));
          const wrote = await fileIo.write(file.fd, scratch.buffer, { length });
          if (!Number.isSafeInteger(wrote) || wrote < 1 || wrote > length) throw new Error('COVER_DECODE_SHORT_WRITE');
          offset += wrote;
        }
        await fileIo.fsync(file.fd);
      } finally {
        await fileIo.close(file);
      }
      if (!current()) throw new Error('COVER_DECODE_CANCELLED');
      await fileIo.rename(temporary, path);
    } catch (error) {
      await unlinkIfPresent(temporary).catch((): void => { /* Failed cover temp is disposable. */ });
      throw error;
    }
  }

  async load(transferId: string, current: () => boolean): Promise<CoverDecodeStoredBytes | undefined> {
    const record = this.records.get(transferId);
    if (record === undefined) return undefined;
    if (!current()) throw new Error('COVER_DECODE_CANCELLED');
    const stat = await statIfPresent(record.filePath);
    if (stat === undefined || stat.isFile() !== true || stat.size !== record.bytes) {
      await this.forget(transferId);
      return undefined;
    }
    const file = await fileIo.open(record.filePath, fileIo.OpenMode.READ_ONLY);
    try {
      const bytes = new Uint8Array(record.bytes);
      const scratch = new Uint8Array(Math.min(CHUNK, record.bytes));
      let offset = 0;
      while (offset < record.bytes) {
        if (!current()) throw new Error('COVER_DECODE_CANCELLED');
        const length = Math.min(scratch.length, record.bytes - offset);
        const read = await fileIo.read(file.fd, scratch.buffer, { length });
        if (!Number.isSafeInteger(read) || read < 0 || read > length) throw new Error('COVER_DECODE_OUTPUT_LENGTH');
        if (read === 0) break;
        bytes.set(scratch.subarray(0, read), offset);
        offset += read;
      }
      if (offset !== record.bytes) {
        await this.forget(transferId);
        return undefined;
      }
      if (!current()) throw new Error('COVER_DECODE_CANCELLED');
      return { transferId, fileUri: record.fileUri, bytes };
    } finally {
      await fileIo.close(file);
    }
  }

  async forget(transferId: string): Promise<void> {
    const record = this.records.get(transferId);
    if (record === undefined) return;
    this.records.delete(transferId);
    await unlinkIfPresent(record.filePath).catch((): void => { /* Best-effort removal of cancelled cover bytes. */ });
  }

  releaseAll(): void {
    const records = Array.from(this.records.values());
    this.records.clear();
    for (const record of records) {
      void unlinkIfPresent(record.filePath).catch((): void => { /* Cover cache files are rebuildable. */ });
    }
  }

  /** Removes stale `cover-*.bin` and `.cover-tmp-*` orphans while retaining active writes, live records, and unknown entries. */
  async cleanupOrphans(shouldCancel: () => boolean = (): boolean => false): Promise<CoverDecodeCleanupResult> {
    const directory = this.directory;
    if (directory.length === 0 || shouldCancel()) {
      return { removed: 0, retained: 0, failed: 0 };
    }
    let names: string[];
    try {
      names = await fileIo.listFile(directory);
    } catch (error) {
      if (isMissingFile(error)) return { removed: 0, retained: 0, failed: 0 };
      throw error;
    }
    let removed = 0;
    let retained = 0;
    let failed = 0;
    for (let i = 0; i < names.length; i += 1) {
      if (shouldCancel() || this.directory !== directory) break;
      const name = names[i];
      if (!ORPHAN_FILE_PATTERN.test(name)) {
        retained += 1;
        continue;
      }
      const fullPath = `${directory}/${name}`;
      if (this.isProtectedPath(fullPath)) {
        retained += 1;
        continue;
      }
      try {
        const stat = await statIfPresent(fullPath);
        if (stat === undefined) continue;
        if (stat.isFile() !== true || this.isProtectedPath(fullPath) || shouldCancel() || this.directory !== directory) {
          retained += 1;
          continue;
        }
        await unlinkIfPresent(fullPath);
        removed += 1;
      } catch (_) {
        failed += 1;
      }
    }
    return { removed, retained, failed };
  }

  private isProtectedPath(fullPath: string): boolean {
    if (this.activePaths.has(fullPath)) return true;
    let found = false;
    this.records.forEach((record: CoverDecodeRecord): void => {
      if (record.filePath === fullPath) found = true;
    });
    return found;
  }

  private trim(): void {
    while (this.records.size > MAX_RECORDS) {
      const oldest = this.records.keys().next();
      if (oldest.done === true) break;
      const record = this.records.get(oldest.value);
      this.records.delete(oldest.value);
      if (record !== undefined) {
        void unlinkIfPresent(record.filePath).catch((): void => { /* Evicted cover bytes are rebuildable. */ });
      }
    }
  }
}
