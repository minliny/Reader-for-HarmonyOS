import fileIo from '@ohos.file.fs';
import cryptoFramework from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import type { BusinessError } from '@ohos.base';
import { readMangaAtomicPayload } from './MangaAtomicPayloadPort';
import { ReadingOfflineMaterializationError } from '../contracts/ReadingOfflineContract';
import {
  FILE_SYSTEM_NO_SPACE_ERROR,
  MAX_READING_IMAGE_BYTES,
  READING_IMAGE_WRITE_CHUNK_BYTES,
} from './ReadingImageDiskCacheTypes';

export function isNotFoundError(error: unknown): boolean {
  const code = (error as { code?: number | string } | undefined)?.code;
  return code === 13900002 || code === 'ENOENT';
}

export function assertOperationCurrent(isCurrent?: () => boolean): void {
  if (isCurrent !== undefined && !isCurrent()) {
    throw new Error('offline reading image operation was superseded');
  }
}

export async function sha256Bytes(value: Uint8Array): Promise<string> {
  const digest = cryptoFramework.createMd('SHA256');
  await digest.update({ data: value });
  const output = await digest.digest();
  const alphabet = '0123456789abcdef';
  let result = '';
  for (const byte of output.data) {
    result += alphabet.charAt((byte >>> 4) & 0x0f);
    result += alphabet.charAt(byte & 0x0f);
  }
  return result;
}

export async function sha256Text(value: string): Promise<string> {
  return sha256Bytes(new util.TextEncoder().encodeInto(value));
}

export async function ensureDirectory(path: string): Promise<void> {
  if (await fileIo.access(path)) {
    return;
  }
  try {
    await fileIo.mkdir(path, true);
  } catch (error) {
    const exists = await fileIo.access(path);
    if (!exists) {
      throw error;
    }
  }
}

export async function statIfPresent(path: string): Promise<fileIo.Stat | undefined> {
  try {
    return await fileIo.stat(path);
  } catch (error) {
    if (isNotFoundError(error)) {
      return undefined;
    }
    throw error;
  }
}

export async function listFileIfPresent(path: string): Promise<string[]> {
  try {
    return await fileIo.listFile(path);
  } catch (error) {
    if (isNotFoundError(error)) {
      return [];
    }
    throw error;
  }
}

export async function removeEmptyDirectory(directory: string): Promise<void> {
  try {
    if ((await fileIo.listFile(directory)).length === 0) {
      await fileIo.rmdir(directory);
    }
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
  }
}

export async function validResourceFile(path: string): Promise<boolean> {
  if (!(await fileIo.access(path))) {
    return false;
  }
  const stat = await fileIo.stat(path);
  return !stat.isDirectory() && Number.isSafeInteger(stat.size) &&
    stat.size > 0 && stat.size <= MAX_READING_IMAGE_BYTES;
}

export async function readResourceFingerprint(path: string): Promise<string | undefined> {
  const stat = await fileIo.stat(path);
  if (!stat.isFile() || typeof stat.mtimeNs !== 'bigint' || typeof stat.ctimeNs !== 'bigint') {
    return undefined;
  }
  return `${stat.ino.toString()}:${stat.size}:${stat.mtimeNs.toString()}:${stat.ctimeNs.toString()}`;
}

export async function readMangaMetadataBytes(
  path: string,
  maximumBytes: number,
  isCurrent: () => boolean,
): Promise<Uint8Array> {
  assertOperationCurrent(isCurrent);
  const stat = await fileIo.stat(path);
  if (!stat.isFile() || stat.size <= 0 || stat.size > maximumBytes) {
    throw new Error('MANGA_ATOMIC_PAYLOAD_BUDGET');
  }
  const bytes = await readMangaAtomicPayload(path, stat.size, maximumBytes, isCurrent, true);
  assertOperationCurrent(isCurrent);
  return bytes;
}

export async function readTextAtomicMetadataBytes(
  path: string,
  isCurrent: () => boolean,
): Promise<Uint8Array | undefined> {
  assertOperationCurrent(isCurrent);
  const stat = await fileIo.stat(path);
  if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size <= 0) {
    return undefined;
  }
  const bytes = await readMangaAtomicPayload(path, stat.size, stat.size, isCurrent, 'text-manifest');
  assertOperationCurrent(isCurrent);
  return bytes;
}

export async function readRawResourceBytes(
  path: string,
  isCurrent: () => boolean,
): Promise<Uint8Array | undefined> {
  assertOperationCurrent(isCurrent);
  if (!(await fileIo.access(path))) {
    return undefined;
  }
  const stat = await fileIo.stat(path);
  if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size <= 0 || stat.size > MAX_READING_IMAGE_BYTES) {
    return undefined;
  }
  const bytes = await readMangaAtomicPayload(path, stat.size, MAX_READING_IMAGE_BYTES, isCurrent);
  assertOperationCurrent(isCurrent);
  return bytes;
}

export async function performAtomicFileWrite(
  path: string,
  tmpPath: string,
  bytes: Uint8Array,
  isCurrent?: () => boolean,
): Promise<void> {
  try {
    assertOperationCurrent(isCurrent);
    const file = await fileIo.open(
      tmpPath,
      fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC,
    );
    let written = false;
    try {
      let writtenBytes = 0;
      while (writtenBytes < bytes.byteLength) {
        assertOperationCurrent(isCurrent);
        const chunk = bytes.slice(
          writtenBytes,
          Math.min(bytes.byteLength, writtenBytes + READING_IMAGE_WRITE_CHUNK_BYTES),
        );
        const wrote = await fileIo.write(file.fd, chunk.buffer);
        if (!Number.isSafeInteger(wrote) || wrote <= 0 || wrote > chunk.byteLength) {
          throw new Error('offline reading image destination stopped accepting bytes');
        }
        writtenBytes += wrote;
      }
      await fileIo.fsync(file.fd);
      written = true;
    } finally {
      try {
        await fileIo.close(file);
      } catch (error) {
        if (written) {
          throw error;
        }
      }
    }
    assertOperationCurrent(isCurrent);
    await fileIo.rename(tmpPath, path);
  } catch (error) {
    try {
      await fileIo.unlink(tmpPath);
    } catch (_) {
      // Temp file may not exist yet; the original write error is handled below.
    }
    if ((error as BusinessError).code === FILE_SYSTEM_NO_SPACE_ERROR) {
      throw new ReadingOfflineMaterializationError(
        'storage_full',
        'MANGA_CACHE_STORAGE_FULL',
      );
    }
    throw error;
  }
}

export function toRelativeBlobPath(rootDirectory: string, fullPath: string): string | undefined {
  const prefix = `${rootDirectory}/`;
  if (!fullPath.startsWith(prefix)) {
    return undefined;
  }
  const rel = fullPath.substring(prefix.length);
  if (rel.length === 0 || rel.startsWith('/') || rel.includes('\\') || rel.includes(':')) {
    return undefined;
  }
  const segments = rel.split('/');
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      return undefined;
    }
  }
  return rel;
}

export function resolveRelativeBlobPath(rootDirectory: string, relativePath: string): string | undefined {
  const trimmed = relativePath.trim();
  if (trimmed.length === 0 || trimmed.startsWith('/') || trimmed.startsWith('\\') ||
    trimmed.includes('\\') || trimmed.includes(':')) {
    return undefined;
  }
  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      return undefined;
    }
  }
  return `${rootDirectory}/${trimmed}`;
}

/**
 * Slim binary blob I/O helper for reading-resource payloads.
 * Owns atomic dual-lane writes, bounded worker-backed reads, and file unlinks,
 * while Core `device_aux.db` (`aux.imageCache.*`) owns metadata, LRU, and policy.
 */
export class BlobFileStore {
  private readonly inFlightWrites = new Map<string, Promise<void>>();
  private writeLaneA: Promise<void> = Promise.resolve();
  private writeLaneB: Promise<void> = Promise.resolve();
  private nextWriteLane: number = 0;
  private nextTemporaryFile: number = 0;

  hasInFlightWrite(path: string): boolean {
    return this.inFlightWrites.has(path);
  }

  async writeAtomicBytes(
    path: string,
    bytes: Uint8Array,
    isCurrent?: () => boolean,
    hooks?: {
      onBegin?: () => void;
      onEnd?: () => void;
      onCommit?: () => Promise<void>;
      onError?: () => void;
    },
  ): Promise<void> {
    const existing = this.inFlightWrites.get(path);
    if (existing !== undefined) {
      return existing;
    }
    const operation = this.enqueueWrite(async (): Promise<void> => {
      try {
        this.nextTemporaryFile += 1;
        await performAtomicFileWrite(path, `${path}.tmp-${this.nextTemporaryFile}`, bytes, isCurrent);
      } catch (error) {
        hooks?.onError?.();
        throw error;
      }
      if (hooks?.onCommit !== undefined) {
        await hooks.onCommit();
      }
    });
    hooks?.onBegin?.();
    this.inFlightWrites.set(path, operation);
    try {
      await operation;
    } finally {
      if (this.inFlightWrites.get(path) === operation) {
        this.inFlightWrites.delete(path);
        hooks?.onEnd?.();
      }
    }
  }

  async unlinkFile(path: string): Promise<boolean> {
    try {
      await fileIo.unlink(path);
      return true;
    } catch (error) {
      if (isNotFoundError(error)) {
        return false;
      }
      throw error;
    }
  }

  private async enqueueWrite(operation: () => Promise<void>): Promise<void> {
    const laneA = this.nextWriteLane % 2 === 0;
    this.nextWriteLane += 1;
    const predecessor = laneA ? this.writeLaneA : this.writeLaneB;
    let release: () => void = (): void => {};
    const tail = new Promise<void>((resolve): void => {
      release = resolve;
    });
    if (laneA) {
      this.writeLaneA = tail;
    } else {
      this.writeLaneB = tail;
    }
    await predecessor;
    try {
      await operation();
    } finally {
      release();
    }
  }
}
