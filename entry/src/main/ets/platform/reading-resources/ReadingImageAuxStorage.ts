import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import type { JsonObject } from '@reader/core-harmony';
import {
  listFileIfPresent,
  performAtomicFileWrite,
  readMangaMetadataBytes,
  readRawResourceBytes,
  readTextAtomicMetadataBytes,
  resolveRelativeBlobPath,
  sha256Bytes,
  statIfPresent,
  toRelativeBlobPath,
} from './BlobFileStore';
import {
  CACHE_FORMAT_VERSION,
  LEGACY_CACHE_FORMAT_VERSION,
  MANGA_IDENTITY_METADATA_BYTES,
  MANGA_MANIFEST_METADATA_BYTES,
  type ReadingImageChapterManifest,
} from './ReadingImageDiskCacheTypes';

export interface ImageCacheAuxBackend {
  request(method: string, params: JsonObject, options?: { timeoutMs?: number }): Promise<{ data: JsonObject }>;
  migrationMarkerPath?: string;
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

function defaultMarkerPath(rootDirectory: string): string {
  return `${rootDirectory}/.aux-image-cache-backfilled.v1`;
}

function parseManifestJson(bytes: Uint8Array): ReadingImageChapterManifest | undefined {
  try {
    const raw = util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes);
    const value = JSON.parse(raw) as ReadingImageChapterManifest;
    if ((value.formatVersion !== CACHE_FORMAT_VERSION && value.formatVersion !== LEGACY_CACHE_FORMAT_VERSION) ||
      typeof value.sourceId !== 'string' || value.sourceId.trim().length === 0 ||
      typeof value.bookId !== 'string' || value.bookId.trim().length === 0 ||
      !Number.isSafeInteger(value.chapterIndex) || value.chapterIndex < 0 ||
      typeof value.contentVersion !== 'string' || value.contentVersion.trim().length === 0 ||
      !Array.isArray(value.resourceHashes)) {
      return undefined;
    }
    return value;
  } catch (_) {
    return undefined;
  }
}

/**
 * Coordinates Core `device_aux.db` (`aux.imageCache.*`) metadata, LRU/TTL
 * eviction, pinning, and policy with Host `BlobFileStore` blob unlinking
 * and one-time lossless backfill of existing `images-v2` directories.
 */
export class ReadingImageAuxStorage {
  private backend: ImageCacheAuxBackend | undefined = undefined;
  private backfillPromise: Promise<void> | undefined = undefined;
  private backfillBackend: ImageCacheAuxBackend | undefined = undefined;
  private nextTempId: number = 0;

  isAttached(): boolean {
    return this.backend !== undefined;
  }

  attach(backend: ImageCacheAuxBackend): void {
    this.backend = backend;
    this.backfillPromise = undefined;
    this.backfillBackend = undefined;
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
  ): Promise<void> {
    const backend = this.backend;
    if (backend === undefined || !isOpen()) {
      return;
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
        await this.backfillDirectory(backend, rootDirectory, rootDirectory, isOpen, undefined);
      }
      if (!isOpen()) {
        return;
      }
      const slash = markerPath.lastIndexOf('/');
      if (slash > 0) {
        const dir = markerPath.substring(0, slash);
        if (!(await fileIo.access(dir))) {
          await fileIo.mkdir(dir, true);
        }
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
      const absPath = resolveRelativeBlobPath(rootDirectory, replaced);
      if (absPath !== undefined) {
        await unlinkBlob(absPath);
      }
    }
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
  ): Promise<AuxImageCacheEvictionResult> {
    const backend = this.backend;
    if (backend === undefined) {
      return { removedCount: 0, freedBytes: 0, evictedBlobPaths: [], remainingBytes: 0, remainingEntries: 0 };
    }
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
      for (const rel of parsed.evictedBlobPaths) {
        const abs = resolveRelativeBlobPath(rootDirectory, rel);
        if (abs !== undefined) {
          await unlinkBlob(abs);
          await unlinkBlob(`${abs}.sha256`);
        }
      }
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
    const payload: JsonObject = { nowMs: params.nowMs ?? Date.now() };
    if (params.maxBytes !== undefined) payload['maxBytes'] = params.maxBytes;
    if (params.maxEntries !== undefined) payload['maxEntries'] = params.maxEntries;
    if (params.maxAgeMs !== undefined) payload['maxAgeMs'] = params.maxAgeMs;
    const result = await backend.request('aux.imageCache.evict', payload);
    const parsed = this.parseEvictionResult(result.data);
    for (const rel of parsed.evictedBlobPaths) {
      if (canUnlink !== undefined && !canUnlink(rel)) {
        continue;
      }
      const abs = resolveRelativeBlobPath(rootDirectory, rel);
      if (abs !== undefined) {
        await unlinkBlob(abs);
        await unlinkBlob(`${abs}.sha256`);
      }
    }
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

  private async backfillDirectory(
    backend: ImageCacheAuxBackend,
    rootDirectory: string,
    directory: string,
    isOpen: () => boolean,
    inheritedOwner: { sourceId: string; bookId: string; chapterIndex?: number; manga: boolean } | undefined,
  ): Promise<void> {
    if (!isOpen()) {
      return;
    }
    const names = await listFileIfPresent(directory);
    if (names.length === 0) {
      return;
    }
    const nameSet = new Set<string>(names);
    let owner = inheritedOwner;

    if (nameSet.has('manga-identity.json')) {
      try {
        const raw = await readMangaMetadataBytes(`${directory}/manga-identity.json`, MANGA_IDENTITY_METADATA_BYTES, isOpen);
        const parsed = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(raw)) as Record<string, unknown>;
        if (typeof parsed['sourceId'] === 'string' && parsed['sourceId'].trim().length > 0 &&
          typeof parsed['bookId'] === 'string' && parsed['bookId'].trim().length > 0) {
          owner = { sourceId: parsed['sourceId'], bookId: parsed['bookId'], manga: true };
        }
      } catch (_) {
        // Corrupt identity metadata keeps existing files untouched on disk.
      }
    }
    for (const manifestName of ['manifest.json', 'manifest-script-bgra-v2.json', 'text-identity.json']) {
      if (!nameSet.has(manifestName)) {
        continue;
      }
      try {
        const bytes = directory.includes('/.manga/') || manifestName === 'manifest-script-bgra-v2.json'
          ? await readMangaMetadataBytes(`${directory}/${manifestName}`, MANGA_MANIFEST_METADATA_BYTES, isOpen)
          : await readTextAtomicMetadataBytes(`${directory}/${manifestName}`, isOpen);
        if (bytes === undefined) {
          continue;
        }
        const parsed = parseManifestJson(bytes);
        if (parsed !== undefined) {
          owner = {
            sourceId: parsed.sourceId,
            bookId: parsed.bookId,
            chapterIndex: parsed.chapterIndex,
            manga: parsed.manga === true || directory.includes('/.manga/'),
          };
          break;
        }
      } catch (_) {
        // Ignore unreadable legacy manifests while keeping files intact.
      }
    }

    for (const name of names) {
      if (!isOpen()) {
        return;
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
        await this.backfillDirectory(backend, rootDirectory, absPath, isOpen, owner);
        continue;
      }
      if (!stat.isFile() || !name.endsWith('.bin') || stat.size <= 0) {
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
        } catch (_) {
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
      const isManga = owner?.manga === true || relPath.includes('/.manga/');
      const url = owner !== undefined
        ? `cached://${encodeURIComponent(owner.sourceId)}/${encodeURIComponent(owner.bookId)}/${encodeURIComponent(name)}`
        : `cached://legacy/${encodeURIComponent(relPath)}`;
      const putParams: JsonObject = {
        cacheKey: relPath,
        url,
        contentHash,
        relativeBlobPath: relPath,
        byteSize: stat.size,
        pinned: isManga,
        nowMs: Date.now(),
      };
      if (owner !== undefined) {
        putParams['sourceId'] = owner.sourceId;
        putParams['bookId'] = owner.bookId;
        if (owner.chapterIndex !== undefined) {
          putParams['chapterIndex'] = owner.chapterIndex;
        }
      }
      await backend.request('aux.imageCache.put', putParams);
    }
  }
}
