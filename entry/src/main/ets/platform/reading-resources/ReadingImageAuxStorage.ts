import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import type { JsonObject } from '@reader/core-harmony';
import { errorMessageOf } from '../../common/ErrorMessage';
import {
  isNotFoundError,
  listFileIfPresent,
  performAtomicFileWrite,
  readMangaMetadataBytes,
  readRawResourceBytes,
  resolveRelativeBlobPath,
  sha256Bytes,
  statIfPresent,
  toRelativeBlobPath,
} from './BlobFileStore';
import {
  assertMangaStorageChapter,
  bookHash,
  isTextOwnershipManifest,
  legacyBookHash,
  readDiskManifestIdentityAnyVersion,
  readTextManifestIdentityAnyVersion,
  sameChapterIdentity,
  sha256Text,
} from './ReadingImageDiskFsOps';
import {
  CACHE_FORMAT_VERSION,
  LEGACY_CACHE_FORMAT_VERSION,
  MANGA_IDENTITY_METADATA_BYTES,
  MANGA_SCRIPT_CACHE_PROFILE,
  TEXT_CACHE_OWNER,
  type MangaStorageChapter,
} from './ReadingImageDiskCacheTypes';

export interface ImageCacheAuxBackend {
  request(method: string, params: JsonObject, options?: { timeoutMs?: number }): Promise<{ data: JsonObject }>;
  migrationMarkerPath?: string;
  pendingUnlinksPath?: string;
}

export interface AuxImageCacheEvictionResult {
  removedCount: number;
  freedBytes: number;
  evictedBlobPaths: string[];
  remainingBytes: number;
  remainingEntries: number;
}

export interface AuxImageCachePolicyRecord {
  maxBytes: number;
  maxEntries?: number;
  maxAgeMs?: number;
  updatedAtMs: number;
}

export interface AuxImageCachePutInput {
  cacheKey: string;
  url: string;
  sourceId?: string;
  bookId?: string;
  chapterIndex?: number;
  contentHash: string;
  relativeBlobPath: string;
  byteSize: number;
  pinned?: boolean;
  nowMs?: number;
}

export interface LegacyPolicySnapshot {
  limitMb?: number;
  cleanupAfterDays: number;
}

type PendingAuxIndexOp =
  | {
    kind: 'put';
    input: AuxImageCachePutInput;
    rootDirectory: string;
    unlinkBlob: (absPath: string) => Promise<void>;
  }
  | {
    kind: 'touch';
    cacheKey: string;
  }
  | {
    kind: 'delete';
    cacheKey: string;
  };

interface PendingUnlinkRecord {
  relPath: string;
  size?: number;
  mtime?: string;
}

interface PendingUnlinkTarget {
  relPath: string;
  expectedByteSize?: number;
}

const PENDING_UNLINKS_CHUNK_BYTES = 32 * 1024;

interface VerifiedBackfillOwner {
  sourceId: string;
  bookId: string;
  chapterIndex?: number;
  manga: boolean;
  hashes: Set<string>;
}

function parentDirectoryOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash > 0 ? path.substring(0, slash) : path;
}

function basenameOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.substring(slash + 1) : path;
}

function defaultMarkerPath(rootDirectory: string): string {
  return `${parentDirectoryOf(rootDirectory)}/.aux-image-cache-backfilled.v1`;
}

function defaultPendingUnlinksPath(rootDirectory: string): string {
  return `${parentDirectoryOf(rootDirectory)}/.aux-image-pending-unlinks.json`;
}

function isCorruptMetadataError(error: unknown): boolean {
  if (error instanceof SyntaxError || error instanceof TypeError) {
    return true;
  }
  if (error instanceof Error) {
    return error.message === 'MANGA_ATOMIC_PAYLOAD_BUDGET' ||
      error.message.endsWith('must be non-blank');
  }
  return false;
}

/**
 * Coordinates Core `device_aux.db` (`aux.imageCache.*`) metadata, LRU/TTL
 * eviction, pinning, and policy with Host `BlobFileStore` blob unlinking,
 * retryable index/unlink journals, and lossless `images-v2` backfill.
 */
export class ReadingImageAuxStorage {
  private backend: ImageCacheAuxBackend | undefined = undefined;
  private backfillPromise: Promise<void> | undefined = undefined;
  private backfillBackend: ImageCacheAuxBackend | undefined = undefined;
  private nextTempId: number = 0;
  private readonly pendingUnlinks = new Map<string, PendingUnlinkRecord>();
  private pendingUnlinksLoaded: boolean = false;
  private pendingUnlinkTail: Promise<void> = Promise.resolve();
  private readonly pathGuards = new Map<string, Promise<void>>();
  private readonly pendingIndexOps = new Map<string, PendingAuxIndexOp>();
  private indexSyncTail: Promise<void> = Promise.resolve();

  runWithPathGuard<T>(relPath: string, work: () => Promise<T>): Promise<T> {
    const previous = this.pathGuards.get(relPath) ?? Promise.resolve();
    const task = previous.catch((): void => {
      // Earlier error on this path must not stall subsequent guarded operations.
    }).then(work);
    const settled = task.then((): void => {}, (): void => {});
    this.pathGuards.set(relPath, settled);
    return task.finally((): void => {
      if (this.pathGuards.get(relPath) === settled) {
        this.pathGuards.delete(relPath);
      }
    });
  }

  retirePendingUnlink(relPath: string): void {
    this.pendingUnlinks.delete(relPath);
  }

  isAttached(): boolean {
    return this.backend !== undefined;
  }

  attach(backend: ImageCacheAuxBackend): void {
    this.backend = backend;
    this.backfillPromise = undefined;
    this.backfillBackend = undefined;
    this.pendingUnlinksLoaded = false;
  }

  detach(backend?: ImageCacheAuxBackend): void {
    if (backend !== undefined && this.backend !== backend) {
      return;
    }
    this.backend = undefined;
    this.backfillPromise = undefined;
    this.backfillBackend = undefined;
  }

  async ensureBackfilled(
    rootDirectory: string,
    isOpen: () => boolean,
    readLegacyPolicy: () => Promise<LegacyPolicySnapshot | undefined>,
    defaultMaxBytes: number,
    unlinkBlob?: (absPath: string) => Promise<void>,
    canUnlink?: (relativeBlobPath: string) => boolean,
  ): Promise<void> {
    const backend = this.backend;
    if (backend === undefined || !isOpen()) {
      return;
    }
    if (unlinkBlob !== undefined) {
      await this.drainPendingUnlinks(rootDirectory, unlinkBlob, canUnlink);
    }
    if (this.backfillPromise !== undefined && this.backfillBackend === backend) {
      return this.backfillPromise;
    }
    const markerPath = backend.migrationMarkerPath ?? defaultMarkerPath(rootDirectory);
    const task = (async (): Promise<void> => {
      if (await fileIo.access(markerPath)) {
        return;
      }
      await this.migratePolicyIfUnset(backend, readLegacyPolicy, defaultMaxBytes);
      if ((await statIfPresent(rootDirectory))?.isDirectory() === true) {
        await this.backfillDirectory(backend, rootDirectory, rootDirectory, isOpen);
      }
      if (!isOpen()) {
        return;
      }
      const dir = parentDirectoryOf(markerPath);
      if (dir !== markerPath && !(await fileIo.access(dir))) {
        await fileIo.mkdir(dir, true);
      }
      this.nextTempId += 1;
      await performAtomicFileWrite(
        markerPath,
        `${markerPath}.tmp-${this.nextTempId}`,
        new util.TextEncoder().encodeInto('backfilled-v1\n'),
        isOpen,
      );
    })().catch((error: Error): void => {
      if (this.backfillPromise === task) {
        this.backfillPromise = undefined;
        this.backfillBackend = undefined;
      }
      throw error;
    });
    this.backfillBackend = backend;
    this.backfillPromise = task;
    return task;
  }

  async putEntry(
    input: AuxImageCachePutInput,
    rootDirectory: string,
    unlinkBlob: (absPath: string) => Promise<void>,
  ): Promise<void> {
    const backend = this.backend;
    if (backend === undefined) {
      return;
    }
    await this.putEntryWithBackend(backend, input, rootDirectory, unlinkBlob);
  }

  async syncPut(
    input: AuxImageCachePutInput,
    rootDirectory: string,
    unlinkBlob: (absPath: string) => Promise<void>,
  ): Promise<void> {
    if (this.backend === undefined) {
      return;
    }
    this.pendingIndexOps.set(input.cacheKey, { kind: 'put', input, rootDirectory, unlinkBlob });
    await this.tryFlushPendingIndexOps();
  }

  async syncHit(
    input: AuxImageCachePutInput,
    rootDirectory: string,
    unlinkBlob: (absPath: string) => Promise<void>,
  ): Promise<void> {
    const backend = this.backend;
    if (backend === undefined) {
      return;
    }
    try {
      await this.flushPendingIndexOpsInternal();
      const existing = await this.getEntry(input.cacheKey, true);
      if (existing === undefined) {
        await this.putEntryWithBackend(backend, input, rootDirectory, unlinkBlob);
      }
    } catch (error) {
      if (!this.pendingIndexOps.has(input.cacheKey)) {
        this.pendingIndexOps.set(input.cacheKey, { kind: 'put', input, rootDirectory, unlinkBlob });
      }
      console.warn('[ReadingImageAuxStorage] aux image cache hit sync deferred:', errorMessageOf(error));
    }
  }

  async syncDeleteKeys(cacheKeys: readonly string[]): Promise<void> {
    if (this.backend === undefined || cacheKeys.length === 0) {
      return;
    }
    for (const key of cacheKeys) {
      if (key.trim().length > 0) {
        this.pendingIndexOps.set(key, { kind: 'delete', cacheKey: key });
      }
    }
    await this.tryFlushPendingIndexOps();
  }

  async getEntry(cacheKey: string, touch: boolean = true): Promise<JsonObject | undefined> {
    const backend = this.backend;
    if (backend === undefined) {
      return undefined;
    }
    const result = await backend.request('aux.imageCache.get', {
      cacheKey,
      touch,
      nowMs: Date.now(),
    });
    const entry = result.data['entry'];
    return entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? (entry as JsonObject)
      : undefined;
  }

  async touchEntry(cacheKey: string): Promise<boolean> {
    const backend = this.backend;
    if (backend === undefined) {
      return false;
    }
    const result = await backend.request('aux.imageCache.touch', {
      cacheKey,
      nowMs: Date.now(),
    });
    return result.data['touched'] === true;
  }

  async setPinned(cacheKey: string, pinned: boolean): Promise<boolean> {
    const backend = this.backend;
    if (backend === undefined) {
      return false;
    }
    const result = await backend.request('aux.imageCache.pin', { cacheKey, pinned });
    return result.data['updated'] === true;
  }

  async deleteEntries(
    filter: {
      cacheKey?: string;
      sourceId?: string;
      bookId?: string;
      chapterIndex?: number;
      clearAll?: boolean;
      includePinned?: boolean;
    },
    rootDirectory: string,
    unlinkBlob?: (absPath: string) => Promise<void>,
    canUnlink?: (relativeBlobPath: string) => boolean,
  ): Promise<AuxImageCacheEvictionResult> {
    const backend = this.backend;
    if (backend === undefined) {
      return { removedCount: 0, freedBytes: 0, evictedBlobPaths: [], remainingBytes: 0, remainingEntries: 0 };
    }
    await this.tryFlushPendingIndexOps();
    const params: JsonObject = {
      clearAll: filter.clearAll === true,
      includePinned: filter.includePinned === true,
    };
    if (filter.cacheKey !== undefined) params['cacheKey'] = filter.cacheKey;
    if (filter.sourceId !== undefined) params['sourceId'] = filter.sourceId;
    if (filter.bookId !== undefined) params['bookId'] = filter.bookId;
    if (filter.chapterIndex !== undefined) params['chapterIndex'] = filter.chapterIndex;
    const result = await backend.request('aux.imageCache.delete', params);
    const parsed = this.parseEvictionResult(result.data);
    if (unlinkBlob !== undefined) {
      const targets = this.extractPendingTargets(result.data, parsed.evictedBlobPaths);
      await this.recordAndDrainUnlinks(targets, rootDirectory, unlinkBlob, canUnlink);
    }
    return parsed;
  }

  async evictEntries(
    params: { maxBytes?: number; maxEntries?: number; maxAgeMs?: number; nowMs?: number },
    rootDirectory: string,
    unlinkBlob: (absPath: string) => Promise<void>,
    canUnlink?: (relativeBlobPath: string) => boolean,
  ): Promise<AuxImageCacheEvictionResult> {
    const backend = this.backend;
    if (backend === undefined) {
      return { removedCount: 0, freedBytes: 0, evictedBlobPaths: [], remainingBytes: 0, remainingEntries: 0 };
    }
    await this.tryFlushPendingIndexOps();
    await this.drainPendingUnlinks(rootDirectory, unlinkBlob, canUnlink);
    const payload: JsonObject = { nowMs: params.nowMs ?? Date.now() };
    if (params.maxBytes !== undefined) payload['maxBytes'] = params.maxBytes;
    if (params.maxEntries !== undefined) payload['maxEntries'] = params.maxEntries;
    if (params.maxAgeMs !== undefined) payload['maxAgeMs'] = params.maxAgeMs;
    const result = await backend.request('aux.imageCache.evict', payload);
    const parsed = this.parseEvictionResult(result.data);
    const targets = this.extractPendingTargets(result.data, parsed.evictedBlobPaths);
    await this.recordAndDrainUnlinks(targets, rootDirectory, unlinkBlob, canUnlink);
    return parsed;
  }

  async getPolicy(): Promise<AuxImageCachePolicyRecord | undefined> {
    const backend = this.backend;
    if (backend === undefined) {
      return undefined;
    }
    const result = await backend.request('aux.imageCache.policy.get', {});
    const data = result.data;
    if (typeof data['maxBytes'] !== 'number' || typeof data['updatedAtMs'] !== 'number') {
      return undefined;
    }
    const record: AuxImageCachePolicyRecord = {
      maxBytes: data['maxBytes'],
      updatedAtMs: data['updatedAtMs'],
    };
    if (typeof data['maxEntries'] === 'number') record.maxEntries = data['maxEntries'];
    if (typeof data['maxAgeMs'] === 'number') record.maxAgeMs = data['maxAgeMs'];
    return record;
  }

  async setPolicy(
    maxBytes: number,
    maxAgeMs: number | undefined,
    maxEntries?: number,
  ): Promise<AuxImageCachePolicyRecord | undefined> {
    const backend = this.backend;
    if (backend === undefined) {
      return undefined;
    }
    const params: JsonObject = {
      maxBytes,
      nowMs: Date.now(),
    };
    if (maxEntries !== undefined) params['maxEntries'] = maxEntries;
    if (maxAgeMs !== undefined) params['maxAgeMs'] = maxAgeMs;
    const result = await backend.request('aux.imageCache.policy.set', params);
    const data = result.data;
    return {
      maxBytes: typeof data['maxBytes'] === 'number' ? data['maxBytes'] : maxBytes,
      maxEntries: typeof data['maxEntries'] === 'number' ? data['maxEntries'] : maxEntries,
      maxAgeMs: typeof data['maxAgeMs'] === 'number' ? data['maxAgeMs'] : maxAgeMs,
      updatedAtMs: typeof data['updatedAtMs'] === 'number' ? data['updatedAtMs'] : Date.now(),
    };
  }

  async stats(): Promise<JsonObject | undefined> {
    const backend = this.backend;
    if (backend === undefined) {
      return undefined;
    }
    return (await backend.request('aux.imageCache.stats', {})).data;
  }

  private async putEntryWithBackend(
    backend: ImageCacheAuxBackend,
    input: AuxImageCachePutInput,
    rootDirectory: string,
    unlinkBlob: (absPath: string) => Promise<void>,
  ): Promise<void> {
    const params: JsonObject = {
      cacheKey: input.cacheKey,
      url: input.url,
      contentHash: input.contentHash,
      relativeBlobPath: input.relativeBlobPath,
      byteSize: input.byteSize,
      pinned: input.pinned === true,
      nowMs: input.nowMs ?? Date.now(),
    };
    if (input.sourceId !== undefined && input.sourceId.trim().length > 0) {
      params['sourceId'] = input.sourceId;
    }
    if (input.bookId !== undefined && input.bookId.trim().length > 0) {
      params['bookId'] = input.bookId;
    }
    if (input.chapterIndex !== undefined && Number.isSafeInteger(input.chapterIndex) && input.chapterIndex >= 0) {
      params['chapterIndex'] = input.chapterIndex;
    }
    const result = await backend.request('aux.imageCache.put', params);
    const replaced = result.data['replacedBlobPath'];
    if (typeof replaced === 'string' && replaced !== input.relativeBlobPath) {
      await this.recordAndDrainUnlinks([{ relPath: replaced }], rootDirectory, unlinkBlob);
    }
  }

  private async tryFlushPendingIndexOps(): Promise<void> {
    if (this.pendingIndexOps.size === 0 || this.backend === undefined) {
      return;
    }
    try {
      await this.flushPendingIndexOpsInternal();
    } catch (error) {
      console.warn('[ReadingImageAuxStorage] aux image cache index sync deferred:', errorMessageOf(error));
    }
  }

  private flushPendingIndexOpsInternal(): Promise<void> {
    const work = this.indexSyncTail.catch((): void => {
      // Previous deferred sync failure must not block subsequent retries.
    }).then(async (): Promise<void> => {
      const backend = this.backend;
      if (backend === undefined || this.pendingIndexOps.size === 0) {
        return;
      }
      for (const entry of Array.from(this.pendingIndexOps.entries())) {
        const key = entry[0];
        const op = entry[1];
        if (this.pendingIndexOps.get(key) !== op) {
          continue;
        }
        if (op.kind === 'put') {
          await this.putEntryWithBackend(backend, op.input, op.rootDirectory, op.unlinkBlob);
        } else if (op.kind === 'touch') {
          await backend.request('aux.imageCache.touch', { cacheKey: op.cacheKey, nowMs: Date.now() });
        } else {
          await backend.request('aux.imageCache.delete', { cacheKey: op.cacheKey, includePinned: true });
        }
        if (this.pendingIndexOps.get(key) === op) {
          this.pendingIndexOps.delete(key);
        }
      }
    });
    this.indexSyncTail = work.catch((): void => {
      // Caller observes the rejection of `work`.
    });
    return work;
  }

  private extractPendingTargets(data: JsonObject, fallbackPaths: readonly string[]): PendingUnlinkTarget[] {
    const sizesByPath = new Map<string, number>();
    const rawEntries = data['evictedEntries'];
    if (Array.isArray(rawEntries)) {
      for (const item of rawEntries) {
        if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
          const obj = item as Record<string, unknown>;
          const rel = obj['relativeBlobPath'];
          const byteSize = obj['byteSize'];
          if (typeof rel === 'string' && rel.trim().length > 0 && typeof byteSize === 'number' && Number.isSafeInteger(byteSize) && byteSize >= 0) {
            sizesByPath.set(rel, byteSize);
          }
        }
      }
    }
    const out: PendingUnlinkTarget[] = [];
    for (const relPath of fallbackPaths) {
      out.push({ relPath, expectedByteSize: sizesByPath.get(relPath) });
    }
    return out;
  }

  private recordAndDrainUnlinks(
    targets: readonly PendingUnlinkTarget[],
    rootDirectory: string,
    unlinkBlob: (absPath: string) => Promise<void>,
    canUnlink?: (relativeBlobPath: string) => boolean,
  ): Promise<void> {
    const work = this.pendingUnlinkTail.catch((): void => {
      // Earlier unlink error keeps pending paths in the journal for retry.
    }).then(async (): Promise<void> => {
      const journalPath = this.backend?.pendingUnlinksPath ?? defaultPendingUnlinksPath(rootDirectory);
      await this.loadPendingUnlinksIfNeeded(journalPath);
      let added = false;
      for (const target of targets) {
        const rel = target.relPath;
        const abs = resolveRelativeBlobPath(rootDirectory, rel);
        if (abs === undefined) {
          continue;
        }
        await this.runWithPathGuard(rel, async (): Promise<void> => {
          const stat = await statIfPresent(abs);
          if (stat === undefined || !stat.isFile()) {
            return;
          }
          if (target.expectedByteSize !== undefined && stat.size !== target.expectedByteSize) {
            // Blob on disk already belongs to a newer write with a different size.
            return;
          }
          const rec: PendingUnlinkRecord = {
            relPath: rel,
            size: stat.size,
            mtime: typeof stat.mtimeNs === 'bigint' ? stat.mtimeNs.toString() : undefined,
          };
          this.pendingUnlinks.set(rel, rec);
          added = true;
        });
      }
      if (added) {
        await this.persistPendingUnlinks(journalPath);
      }
      await this.drainPendingUnlinksUnlocked(journalPath, rootDirectory, unlinkBlob, canUnlink);
    });
    this.pendingUnlinkTail = work.catch((): void => {
      // Error propagates only if caller awaits it; pendingUnlinks stays durable.
    });
    return work;
  }

  async drainPendingUnlinks(
    rootDirectory: string,
    unlinkBlob: (absPath: string) => Promise<void>,
    canUnlink?: (relativeBlobPath: string) => boolean,
  ): Promise<void> {
    if (this.backend === undefined) {
      return;
    }
    await this.recordAndDrainUnlinks([], rootDirectory, unlinkBlob, canUnlink);
  }

  private async drainPendingUnlinksUnlocked(
    journalPath: string,
    rootDirectory: string,
    unlinkBlob: (absPath: string) => Promise<void>,
    canUnlink?: (relativeBlobPath: string) => boolean,
  ): Promise<void> {
    if (this.pendingUnlinks.size === 0) {
      return;
    }
    let changed = false;
    for (const entry of Array.from(this.pendingUnlinks.entries())) {
      const rel = entry[0];
      const rec = entry[1];
      if (canUnlink !== undefined && !canUnlink(rel)) {
        continue;
      }
      const abs = resolveRelativeBlobPath(rootDirectory, rel);
      if (abs === undefined) {
        this.pendingUnlinks.delete(rel);
        changed = true;
        continue;
      }
      await this.runWithPathGuard(rel, async (): Promise<void> => {
        if (this.pendingUnlinks.get(rel) !== rec) {
          return;
        }
        if (canUnlink !== undefined && !canUnlink(rel)) {
          return;
        }
        const currentStat = await statIfPresent(abs);
        if (currentStat === undefined || !currentStat.isFile()) {
          this.pendingUnlinks.delete(rel);
          changed = true;
          return;
        }
        const currentMtime = typeof currentStat.mtimeNs === 'bigint' ? currentStat.mtimeNs.toString() : undefined;
        if ((rec.size !== undefined && currentStat.size !== rec.size) ||
          (rec.mtime !== undefined && currentMtime !== undefined && currentMtime !== rec.mtime)) {
          // A newer version now occupies this path; retire the stale pending unlink.
          this.pendingUnlinks.delete(rel);
          changed = true;
          return;
        }
        try {
          await unlinkBlob(abs);
          await unlinkBlob(`${abs}.sha256`);
          this.pendingUnlinks.delete(rel);
          changed = true;
        } catch (error) {
          console.warn('[ReadingImageAuxStorage] aux blob unlink deferred for retry:', errorMessageOf(error));
        }
      });
    }
    if (changed) {
      await this.persistPendingUnlinks(journalPath);
    }
  }

  private addDecodedPendingRecord(item: unknown): void {
    if (typeof item === 'string' && item.trim().length > 0) {
      this.pendingUnlinks.set(item, { relPath: item });
      return;
    }
    if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const relPath = obj['relPath'];
      if (typeof relPath === 'string' && relPath.trim().length > 0) {
        const rec: PendingUnlinkRecord = { relPath };
        if (typeof obj['size'] === 'number' && Number.isSafeInteger(obj['size']) && obj['size'] >= 0) {
          rec.size = obj['size'];
        }
        if (typeof obj['mtime'] === 'string' && obj['mtime'].length > 0) {
          rec.mtime = obj['mtime'];
        }
        this.pendingUnlinks.set(relPath, rec);
      }
    }
  }

  private async loadPendingUnlinksIfNeeded(journalPath: string): Promise<void> {
    if (this.pendingUnlinksLoaded) {
      return;
    }
    this.pendingUnlinksLoaded = true;
    try {
      if (!(await fileIo.access(journalPath))) {
        return;
      }
      const stat = await statIfPresent(journalPath);
      if (stat === undefined || !stat.isFile() || stat.size <= 0 || stat.size > MANGA_IDENTITY_METADATA_BYTES) {
        return;
      }
      const raw = await readMangaMetadataBytes(journalPath, MANGA_IDENTITY_METADATA_BYTES, (): boolean => true);
      const parsed = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(raw)) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          this.addDecodedPendingRecord(item);
        }
        return;
      }
      if (parsed !== null && typeof parsed === 'object') {
        const manifest = parsed as Record<string, unknown>;
        const generation = manifest['generation'];
        const chunkCount = manifest['chunkCount'];
        if (manifest['formatVersion'] === 1 && typeof generation === 'string' && generation.length > 0 &&
          typeof chunkCount === 'number' && Number.isSafeInteger(chunkCount) && chunkCount > 0) {
          for (let i = 0; i < chunkCount; i += 1) {
            const chunkPath = `${journalPath}.chunk-${generation}-${i}`;
            if (!(await fileIo.access(chunkPath))) {
              continue;
            }
            const chunkBytes = await readMangaMetadataBytes(chunkPath, MANGA_IDENTITY_METADATA_BYTES, (): boolean => true);
            const chunkParsed = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(chunkBytes)) as unknown;
            if (Array.isArray(chunkParsed)) {
              for (const item of chunkParsed) {
                this.addDecodedPendingRecord(item);
              }
            }
          }
        }
      }
    } catch (error) {
      if (!isNotFoundError(error) && !isCorruptMetadataError(error)) {
        this.pendingUnlinksLoaded = false;
        throw error as Error;
      }
    }
  }

  private async cleanupStalePendingChunks(journalPath: string, activeGeneration?: string): Promise<void> {
    const dir = parentDirectoryOf(journalPath);
    const chunkPrefix = `${basenameOf(journalPath)}.chunk-`;
    const activePrefix = activeGeneration === undefined ? undefined : `${chunkPrefix}${activeGeneration}-`;
    for (const name of await listFileIfPresent(dir)) {
      if (!name.startsWith(chunkPrefix)) {
        continue;
      }
      if (activePrefix !== undefined && name.startsWith(activePrefix)) {
        continue;
      }
      try {
        await fileIo.unlink(`${dir}/${name}`);
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }
    }
  }

  private async persistPendingUnlinks(journalPath: string): Promise<void> {
    if (this.pendingUnlinks.size === 0) {
      try {
        await fileIo.unlink(journalPath);
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }
      await this.cleanupStalePendingChunks(journalPath);
      return;
    }
    const dir = parentDirectoryOf(journalPath);
    if (dir !== journalPath && !(await fileIo.access(dir))) {
      await fileIo.mkdir(dir, true);
    }
    const encoder = new util.TextEncoder();
    const chunks: Uint8Array[] = [];
    let currentChunk: PendingUnlinkRecord[] = [];
    for (const rec of this.pendingUnlinks.values()) {
      currentChunk.push(rec);
      const encoded = encoder.encodeInto(JSON.stringify(currentChunk));
      if (encoded.byteLength > PENDING_UNLINKS_CHUNK_BYTES && currentChunk.length > 1) {
        currentChunk.pop();
        chunks.push(encoder.encodeInto(JSON.stringify(currentChunk)));
        currentChunk = [rec];
      }
    }
    if (currentChunk.length > 0) {
      chunks.push(encoder.encodeInto(JSON.stringify(currentChunk)));
    }
    this.nextTempId += 1;
    const generation = `${Date.now()}-${this.nextTempId}`;
    for (let i = 0; i < chunks.length; i += 1) {
      const chunkPath = `${journalPath}.chunk-${generation}-${i}`;
      this.nextTempId += 1;
      await performAtomicFileWrite(chunkPath, `${chunkPath}.tmp-${this.nextTempId}`, chunks[i]);
    }
    this.nextTempId += 1;
    await performAtomicFileWrite(
      journalPath,
      `${journalPath}.tmp-${this.nextTempId}`,
      encoder.encodeInto(JSON.stringify({ formatVersion: 1, generation, chunkCount: chunks.length })),
    );
    await this.cleanupStalePendingChunks(journalPath, generation);
  }

  private parseEvictionResult(data: JsonObject): AuxImageCacheEvictionResult {
    const rawPaths = Array.isArray(data['evictedBlobPaths']) ? data['evictedBlobPaths'] : [];
    const evictedBlobPaths: string[] = [];
    for (const item of rawPaths) {
      if (typeof item === 'string' && item.trim().length > 0) {
        evictedBlobPaths.push(item);
      }
    }
    return {
      removedCount: typeof data['removedCount'] === 'number' ? data['removedCount'] : 0,
      freedBytes: typeof data['freedBytes'] === 'number' ? data['freedBytes'] : 0,
      evictedBlobPaths,
      remainingBytes: typeof data['remainingBytes'] === 'number' ? data['remainingBytes'] : 0,
      remainingEntries: typeof data['remainingEntries'] === 'number' ? data['remainingEntries'] : 0,
    };
  }

  private async migratePolicyIfUnset(
    backend: ImageCacheAuxBackend,
    readLegacyPolicy: () => Promise<LegacyPolicySnapshot | undefined>,
    defaultMaxBytes: number,
  ): Promise<void> {
    const current = await this.getPolicy();
    if (current !== undefined && current.updatedAtMs > 0) {
      return;
    }
    const legacy = await readLegacyPolicy();
    if (legacy === undefined) {
      return;
    }
    const maxBytes = legacy.limitMb !== undefined ? legacy.limitMb * 1024 * 1024 : defaultMaxBytes;
    const maxAgeMs = legacy.cleanupAfterDays * 86400 * 1000;
    await backend.request('aux.imageCache.policy.set', {
      maxBytes,
      maxAgeMs,
      nowMs: Date.now(),
    });
  }

  private async resolveVerifiedDirectoryOwner(
    rootDirectory: string,
    directory: string,
    nameSet: Set<string>,
    isOpen: () => boolean,
  ): Promise<VerifiedBackfillOwner | undefined> {
    const isMangaDir = directory.includes('/.manga/');
    if (isMangaDir) {
      let mangaOwner: MangaStorageChapter | undefined;
      if (nameSet.has('manga-identity.json')) {
        try {
          const raw = await readMangaMetadataBytes(`${directory}/manga-identity.json`, MANGA_IDENTITY_METADATA_BYTES, isOpen);
          const value = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(raw)) as MangaStorageChapter;
          assertMangaStorageChapter(value);
          const expected = `${rootDirectory}/${await bookHash(value.sourceId, value.bookId)}/.manga/` +
            `${await sha256Text(value.chapterId)}/${await sha256Text(value.contentVersion)}`;
          if (expected === directory) {
            mangaOwner = value;
          }
        } catch (error) {
          if (!isNotFoundError(error) && !isCorruptMetadataError(error)) {
            throw error as Error;
          }
        }
      }
      const hashes = new Set<string>();
      for (const profile of [undefined, MANGA_SCRIPT_CACHE_PROFILE]) {
        const manifestFile = profile === undefined ? 'manifest.json' : `manifest-${profile}.json`;
        if (!nameSet.has(manifestFile)) continue;
        const manifest = await readDiskManifestIdentityAnyVersion(
          directory, [CACHE_FORMAT_VERSION, LEGACY_CACHE_FORMAT_VERSION], isOpen, profile, true, true, true,
        );
        if (manifest !== undefined && manifest.manga === true &&
          (mangaOwner === undefined || (
            manifest.sourceId === mangaOwner.sourceId &&
            manifest.bookId === mangaOwner.bookId &&
            manifest.chapterId === mangaOwner.chapterId &&
            manifest.contentVersion === mangaOwner.contentVersion
          ))) {
          const expected = `${rootDirectory}/${await bookHash(manifest.sourceId, manifest.bookId)}/.manga/` +
            `${await sha256Text(manifest.chapterId ?? '')}/${await sha256Text(manifest.contentVersion)}`;
          if (manifest.chapterId !== undefined && expected === directory) {
            mangaOwner = mangaOwner ?? {
              sourceId: manifest.sourceId,
              bookId: manifest.bookId,
              chapterId: manifest.chapterId,
              contentVersion: manifest.contentVersion,
            };
            if (Array.isArray(manifest.resourceHashes)) {
              for (const hash of manifest.resourceHashes) {
                if (typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash)) hashes.add(hash);
              }
            }
          }
        }
      }
      if (mangaOwner === undefined) {
        return undefined;
      }
      // Partially downloaded manga pages before markChapterComplete have valid
      // manga-identity.json plus `<hash>.bin` and `<hash>.bin.sha256` sidecars.
      for (const name of nameSet) {
        if (/^[0-9a-f]{64}\.bin\.sha256$/.test(name)) {
          const hash = name.substring(0, 64);
          if (nameSet.has(`${hash}.bin`)) {
            hashes.add(hash);
          }
        }
      }
      return {
        sourceId: mangaOwner.sourceId,
        bookId: mangaOwner.bookId,
        manga: true,
        hashes,
      };
    }

    // Sequential-layout manga (`images-v2/<bookHash>/<chapterIndex>/<versionHash>`)
    // is still read by loadResource and must remain pinned on backfill.
    let seqMangaOwner: VerifiedBackfillOwner | undefined;
    for (const profile of [undefined, MANGA_SCRIPT_CACHE_PROFILE]) {
      const manifestFile = profile === undefined ? 'manifest.json' : `manifest-${profile}.json`;
      if (!nameSet.has(manifestFile)) continue;
      const manifest = await readDiskManifestIdentityAnyVersion(
        directory, [CACHE_FORMAT_VERSION, LEGACY_CACHE_FORMAT_VERSION], isOpen, profile, true, true, true,
      );
      if (manifest === undefined || manifest.manga !== true || !Array.isArray(manifest.resourceHashes)) {
        continue;
      }
      const expected = `${rootDirectory}/${await bookHash(manifest.sourceId, manifest.bookId)}/${manifest.chapterIndex}/${await sha256Text(manifest.contentVersion)}`;
      if (directory !== expected) {
        continue;
      }
      if (seqMangaOwner === undefined) {
        seqMangaOwner = {
          sourceId: manifest.sourceId,
          bookId: manifest.bookId,
          chapterIndex: manifest.chapterIndex,
          manga: true,
          hashes: new Set<string>(),
        };
      }
      if (seqMangaOwner.sourceId === manifest.sourceId && seqMangaOwner.bookId === manifest.bookId &&
        seqMangaOwner.chapterIndex === manifest.chapterIndex) {
        for (const hash of manifest.resourceHashes) {
          if (typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash)) seqMangaOwner.hashes.add(hash);
        }
      }
    }
    if (seqMangaOwner !== undefined) {
      return seqMangaOwner;
    }

    let textOwner: VerifiedBackfillOwner | undefined;
    if (nameSet.has('manifest.json')) {
      const manifest = await readTextManifestIdentityAnyVersion(
        directory, [CACHE_FORMAT_VERSION, LEGACY_CACHE_FORMAT_VERSION], isOpen, 'manifest.json', true, true,
      );
      if (manifest !== undefined && isTextOwnershipManifest(manifest)) {
        const expected = manifest.formatVersion === CACHE_FORMAT_VERSION
          ? `${rootDirectory}/${await bookHash(manifest.sourceId, manifest.bookId)}/${manifest.chapterIndex}/${await sha256Text(manifest.contentVersion)}`
          : `${parentDirectoryOf(rootDirectory)}/images-v1/${await legacyBookHash(manifest.sourceId, manifest.bookId)}/${manifest.chapterIndex}`;
        if (directory === expected) {
          textOwner = {
            sourceId: manifest.sourceId,
            bookId: manifest.bookId,
            chapterIndex: manifest.chapterIndex,
            manga: false,
            hashes: new Set<string>(manifest.resourceHashes),
          };
        }
      }
    }
    if (nameSet.has('text-identity.json')) {
      const manifest = await readTextManifestIdentityAnyVersion(
        directory, [CACHE_FORMAT_VERSION], isOpen, 'text-identity.json', true, true,
      );
      if (manifest !== undefined && isTextOwnershipManifest(manifest) && manifest.cacheOwner === TEXT_CACHE_OWNER) {
        const expected = `${rootDirectory}/${await bookHash(manifest.sourceId, manifest.bookId)}/${manifest.chapterIndex}/${await sha256Text(manifest.contentVersion)}`;
        if (directory === expected) {
          if (textOwner === undefined) {
            textOwner = {
              sourceId: manifest.sourceId,
              bookId: manifest.bookId,
              chapterIndex: manifest.chapterIndex,
              manga: false,
              hashes: new Set<string>(manifest.resourceHashes),
            };
          } else if (textOwner.sourceId === manifest.sourceId && textOwner.bookId === manifest.bookId &&
            textOwner.chapterIndex === manifest.chapterIndex) {
            for (const hash of manifest.resourceHashes) {
              textOwner.hashes.add(hash);
            }
          }
        }
      }
    }
    return textOwner;
  }

  private async backfillDirectory(
    backend: ImageCacheAuxBackend,
    rootDirectory: string,
    directory: string,
    isOpen: () => boolean,
  ): Promise<void> {
    if (!isOpen()) {
      throw new Error('offline reading image backfill cancelled');
    }
    const names = await listFileIfPresent(directory);
    if (names.length === 0) {
      return;
    }
    const nameSet = new Set<string>(names);
    const verifiedOwner = await this.resolveVerifiedDirectoryOwner(rootDirectory, directory, nameSet, isOpen);

    for (const name of names) {
      if (!isOpen()) {
        throw new Error('offline reading image backfill cancelled');
      }
      if (name === '.clear') {
        continue;
      }
      const absPath = `${directory}/${name}`;
      const stat = await statIfPresent(absPath);
      if (stat === undefined) {
        continue;
      }
      if (stat.isDirectory()) {
        await this.backfillDirectory(backend, rootDirectory, absPath, isOpen);
        continue;
      }
      if (!stat.isFile() || !name.endsWith('.bin') || stat.size <= 0 || verifiedOwner === undefined) {
        continue;
      }
      const hashName = name.substring(0, name.length - 4);
      if (!verifiedOwner.hashes.has(hashName)) {
        continue;
      }
      const relPath = toRelativeBlobPath(rootDirectory, absPath);
      if (relPath === undefined) {
        continue;
      }
      const existing = await backend.request('aux.imageCache.get', { cacheKey: relPath, touch: false });
      if (existing.data['entry'] !== null && existing.data['entry'] !== undefined) {
        continue;
      }
      let contentHash: string | undefined;
      const sidecar = `${absPath}.sha256`;
      if (await fileIo.access(sidecar)) {
        try {
          const hashBytes = await readMangaMetadataBytes(sidecar, 64, isOpen);
          const candidate = util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(hashBytes).trim().toLowerCase();
          if (/^[0-9a-f]{64}$/.test(candidate)) {
            contentHash = candidate;
          }
        } catch (error) {
          if (!isNotFoundError(error) && !isCorruptMetadataError(error)) {
            throw error as Error;
          }
          contentHash = undefined;
        }
      }
      if (contentHash === undefined) {
        const payload = await readRawResourceBytes(absPath, isOpen);
        if (payload === undefined) {
          continue;
        }
        contentHash = await sha256Bytes(payload);
      }
      const url = `cached://${encodeURIComponent(verifiedOwner.sourceId)}/${encodeURIComponent(verifiedOwner.bookId)}/${encodeURIComponent(name)}`;
      const putParams: JsonObject = {
        cacheKey: relPath,
        url,
        sourceId: verifiedOwner.sourceId,
        bookId: verifiedOwner.bookId,
        contentHash,
        relativeBlobPath: relPath,
        byteSize: stat.size,
        pinned: verifiedOwner.manga,
        nowMs: Date.now(),
      };
      if (verifiedOwner.chapterIndex !== undefined) {
        putParams['chapterIndex'] = verifiedOwner.chapterIndex;
      }
      await backend.request('aux.imageCache.put', putParams);
    }
  }
}
