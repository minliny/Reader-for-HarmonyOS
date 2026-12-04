import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import { readerHostFilesDirectory } from '../../common/diagnostics/ReaderPublicFixtureScope';
import { ReadingOfflineMaterializationError } from '../contracts/ReadingOfflineContract';
import {
  MANGA_CACHE_BUDGET_MAX_BYTES,
  MANGA_FOREGROUND_CHECK_MS,
  MANGA_FOREGROUND_RESERVE_BYTES,
  MANGA_IDENTITY_METADATA_BYTES,
  MANGA_READ_TTL_SECONDS,
  type MangaInventoryFile,
  type MangaStorageAuthority,
  type MangaStorageBuckets,
  type MangaStorageCapacity,
  type MangaStorageChapter,
  type MangaStorageCleanup,
  type MangaStorageGrant,
  type MangaStorageReason,
  type MangaStorageScope,
  type MangaWriteReservation,
  type SharedDownloadStoragePolicy,
} from './ReadingImageDiskCacheTypes';
import {
  assertMangaStorageChapter,
  assertNonBlankValue,
  assertOperationCurrent,
  bookMutationKey,
  ensureDirectory,
  isNotFoundError,
  mangaChapterKey,
  readMangaMetadataBytes,
} from './ReadingImageDiskFsOps';
import type { LegacyPolicySnapshot, ReadingImageAuxStorage } from './ReadingImageAuxStorage';

export interface ReadingImageStoragePolicyState {
  closed: boolean;
  configuredCacheLimitBytes: number | undefined;
  configuredCleanupTtlSeconds: number | undefined;
  storagePolicyReady: Promise<void> | undefined;
  mangaExpiryTask: Promise<void> | undefined;
  mangaExpiryTaskTtlSeconds: number | undefined;
  mangaExpiryTaskScope: string;
  mangaLastForegroundCheck: number;
  mangaStorageEpoch: number;
  mangaInventoryRevision: number;
  mangaRestoreRequests: number;
  mangaRestoreBlocked: boolean;
  mangaReservedBytes: number;
  mangaOrdinaryReservedBytes: number;
  mangaOriginalReservedBytes: number;
  mangaDerivedReservedBytes: number;
}

export interface ReadingImageStoragePolicyContext {
  filesDir(): string;
  state: ReadingImageStoragePolicyState;
  mangaAuthority(): MangaStorageAuthority | undefined;
  pinMangaChapter(chapter: MangaStorageChapter): () => void;
  loadMangaStorageAuthority(): Promise<void>;
  enqueueMangaPolicy<T>(operation: () => Promise<T>): Promise<T>;
  hasMangaBusy(key: string): boolean;
  hasMangaEvicting(key: string): boolean;
  setMangaEvicting(key: string, grant: MangaStorageGrant): void;
  clearMangaEvicting(): void;
  hasMangaClaiming(key: string): boolean;
  addMangaClaiming(key: string): void;
  deleteMangaClaiming(key: string): void;
  clearMangaClaiming(): void;
  hasBookMutationTail(bookKey: string): boolean;
  mangaInventory(): Promise<MangaInventoryFile[]>;
  readMangaBudget(): Promise<{ buckets: MangaStorageBuckets; capacity: MangaStorageCapacity; revision: number }>;
  mangaStorageCapacity(): Promise<MangaStorageCapacity>;
  evictMangaCandidates(reason: MangaStorageReason, scope?: MangaStorageScope, enough?: () => Promise<boolean>, batched?: boolean): Promise<void>;
  mangaDeletionFiles(chapter: MangaStorageChapter, files: MangaInventoryFile[]): MangaInventoryFile[] | undefined;
  removeMangaGrant(grant: MangaStorageGrant, isCurrent?: () => boolean): Promise<boolean>;
  writeAtomicBytes(path: string, bytes: Uint8Array): Promise<void>;
  auxStorage?: () => ReadingImageAuxStorage;
  rootDirectory?: () => string;
  unlinkIfPresent?: (path: string) => Promise<void>;
  hasInFlightWrite?: (path: string) => boolean;
}

export function assertMangaPolicyCurrentOps(
  ctx: ReadingImageStoragePolicyContext,
  epoch: number,
  isCurrent?: () => boolean,
): void {
  const s = ctx.state;
  if (s.mangaRestoreRequests > 0 || s.mangaRestoreBlocked) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
  assertOperationCurrent((): boolean => !s.closed && epoch === s.mangaStorageEpoch && isCurrent?.() !== false);
}

export async function loadStoragePolicyOps(ctx: ReadingImageStoragePolicyContext): Promise<void> {
  const s = ctx.state;
  if (s.storagePolicyReady === undefined) {
    let auxFailed = false;
    const work = readStoragePolicyOps(ctx, (): void => { auxFailed = true; });
    s.storagePolicyReady = work;
    try { await work; }
    catch (error) {
      if (s.storagePolicyReady === work) s.storagePolicyReady = undefined;
      throw error;
    }
    if (auxFailed && s.storagePolicyReady === work) {
      s.storagePolicyReady = undefined;
    }
    return;
  }
  const work = s.storagePolicyReady;
  try { await work; }
  catch (error) {
    if (s.storagePolicyReady === work) s.storagePolicyReady = undefined;
    throw error;
  }
}

export async function readLegacyStoragePolicySnapshotOps(
  filesDir: string,
  isOpen: () => boolean,
): Promise<LegacyPolicySnapshot | undefined> {
  const path = `${readerHostFilesDirectory(filesDir)}/reader-offline/storage-policy.json`;
  let bytes: Uint8Array;
  try {
    if (!(await fileIo.access(path))) return undefined;
    bytes = await readMangaMetadataBytes(path, MANGA_IDENTITY_METADATA_BYTES, isOpen);
  } catch (error) {
    if (isNotFoundError(error) || (error instanceof Error && error.message === 'MANGA_ATOMIC_PAYLOAD_BUDGET')) return undefined;
    throw error;
  }
  try {
    const value = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes)) as
      { version: number; limitMb?: number; cleanupAfterDays: number; };
    if (value.version !== 1 || (value.limitMb !== undefined &&
      (!Number.isSafeInteger(value.limitMb) || value.limitMb < 128 || value.limitMb > 10 * 1024)) ||
      !Number.isSafeInteger(value.cleanupAfterDays) || value.cleanupAfterDays < 1 || value.cleanupAfterDays > 365) return undefined;
    return { limitMb: value.limitMb, cleanupAfterDays: value.cleanupAfterDays };
  } catch (_) {
    /* Damaged settings use the safe volume default, never a guessed budget. */
    return undefined;
  }
}

async function readStoragePolicyOps(
  ctx: ReadingImageStoragePolicyContext,
  onAuxFailure?: () => void,
): Promise<void> {
  const aux = ctx.auxStorage?.();
  if (aux !== undefined && aux.isAttached()) {
    try {
      const auxPolicy = await aux.getPolicy();
      if (auxPolicy !== undefined && auxPolicy.updatedAtMs > 0) {
        if (auxPolicy.maxBytes >= 128 * 1024 * 1024 && auxPolicy.maxBytes < MANGA_CACHE_BUDGET_MAX_BYTES) {
          ctx.state.configuredCacheLimitBytes = auxPolicy.maxBytes;
        } else if (auxPolicy.maxBytes >= MANGA_CACHE_BUDGET_MAX_BYTES) {
          ctx.state.configuredCacheLimitBytes = undefined;
        }
        if (auxPolicy.maxAgeMs !== undefined) {
          const days = Math.floor(auxPolicy.maxAgeMs / (24 * 60 * 60 * 1000));
          if (Number.isSafeInteger(days) && days >= 1 && days <= 365) {
            ctx.state.configuredCleanupTtlSeconds = days * 24 * 60 * 60;
          }
        }
        return;
      }
    } catch (error) {
      onAuxFailure?.();
      console.warn('[ReadingImageStoragePolicyOps] aux.getPolicy failed, falling back to storage-policy.json:', String(error));
    }
  }
  const legacy = await readLegacyStoragePolicySnapshotOps(ctx.filesDir(), (): boolean => !ctx.state.closed);
  if (legacy !== undefined) {
    ctx.state.configuredCacheLimitBytes = legacy.limitMb === undefined ? undefined : legacy.limitMb * 1024 * 1024;
    ctx.state.configuredCleanupTtlSeconds = legacy.cleanupAfterDays * 24 * 60 * 60;
  }
}

export async function persistStoragePolicyOps(
  ctx: ReadingImageStoragePolicyContext,
  limitMb: number | undefined,
  cleanupAfterDays: number,
): Promise<void> {
  await loadStoragePolicyOps(ctx);
  await ctx.enqueueMangaPolicy(async (): Promise<void> => {
    const s = ctx.state;
    if (s.closed) throw new Error('MANGA_CACHE_CLOSED');
    const aux = ctx.auxStorage?.();
    if (aux !== undefined && aux.isAttached()) {
      const maxBytes = limitMb === undefined ? MANGA_CACHE_BUDGET_MAX_BYTES : limitMb * 1024 * 1024;
      await aux.setPolicy(maxBytes, cleanupAfterDays * 24 * 60 * 60 * 1000);
    }
    const directory = `${readerHostFilesDirectory(ctx.filesDir())}/reader-offline`;
    await ensureDirectory(directory);
    await ctx.writeAtomicBytes(`${directory}/storage-policy.json`, new util.TextEncoder().encodeInto(
      JSON.stringify({ version: 1, limitMb, cleanupAfterDays })));
    s.configuredCacheLimitBytes = limitMb === undefined ? undefined : limitMb * 1024 * 1024;
    s.configuredCleanupTtlSeconds = cleanupAfterDays * 24 * 60 * 60;
    s.mangaLastForegroundCheck = 0;
  });
}

export async function configureStoragePolicyOps(
  ctx: ReadingImageStoragePolicyContext,
  limitMb: number,
  cleanupAfterDays: number,
): Promise<void> {
  if (!Number.isSafeInteger(limitMb) || limitMb < 128 || limitMb > 10 * 1024 ||
    !Number.isSafeInteger(cleanupAfterDays) || cleanupAfterDays < 1 || cleanupAfterDays > 365) {
    throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
  }
  await persistStoragePolicyOps(ctx, limitMb, cleanupAfterDays);
}

export async function readPolicyOps(ctx: ReadingImageStoragePolicyContext): Promise<SharedDownloadStoragePolicy> {
  const capacity = await ctx.mangaStorageCapacity();
  return {
    capacityBytes: capacity.cacheBudgetBytes,
    expiryDays: (ctx.state.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS) / 86400,
  };
}

export async function configurePolicyOps(
  ctx: ReadingImageStoragePolicyContext,
  policy: SharedDownloadStoragePolicy,
): Promise<SharedDownloadStoragePolicy> {
  if (!Number.isSafeInteger(policy.expiryDays) || policy.expiryDays < 1 || policy.expiryDays > 365 ||
    !Number.isSafeInteger(policy.capacityBytes) || policy.capacityBytes < 0) {
    throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
  }
  const capacity = await ctx.mangaStorageCapacity();
  if (policy.capacityBytes === capacity.cacheBudgetBytes) {
    await persistStoragePolicyOps(ctx, ctx.state.configuredCacheLimitBytes === undefined ? undefined :
      ctx.state.configuredCacheLimitBytes / (1024 * 1024), policy.expiryDays);
  } else {
    const maximum = capacity.totalBytes === undefined ? MANGA_CACHE_BUDGET_MAX_BYTES :
      Math.min(MANGA_CACHE_BUDGET_MAX_BYTES, Math.max(0, capacity.totalBytes - capacity.systemReserveBytes));
    if (policy.capacityBytes < 128 * 1024 * 1024 || policy.capacityBytes > maximum ||
      policy.capacityBytes > MANGA_CACHE_BUDGET_MAX_BYTES || policy.capacityBytes % (1024 * 1024) !== 0) {
      throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
    }
    await configureStoragePolicyOps(ctx, policy.capacityBytes / (1024 * 1024), policy.expiryDays);
  }
  return readPolicyOps(ctx);
}

export async function reserveExternalWriteOps(
  ctx: ReadingImageStoragePolicyContext,
  chapter: MangaStorageChapter,
  bytes: number,
  priority: 'foreground' | 'background' = 'foreground',
  kind: 'original' | 'derived' = 'original',
): Promise<MangaWriteReservation> {
  assertMangaStorageChapter(chapter);
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('invalid manga write reservation');
  const unpin = ctx.pinMangaChapter(chapter);
  let ordinaryReservation = false;
  try {
    await ctx.loadMangaStorageAuthority();
    await ctx.enqueueMangaPolicy(async (): Promise<void> => {
      const s = ctx.state;
      if (s.mangaRestoreRequests > 0 || s.mangaRestoreBlocked) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
      if (ctx.hasMangaEvicting(mangaChapterKey(chapter))) throw new Error('MANGA_CACHE_EVICTING');
      ordinaryReservation = kind === 'derived' ||
        (await ctx.mangaAuthority()?.classify(chapter) ?? 'unknown') !== 'download';
      const headroom = priority === 'background' ? MANGA_FOREGROUND_RESERVE_BYTES : 0;
      let snapshot = await ctx.readMangaBudget();
      let buckets = snapshot.buckets;
      let capacity = snapshot.capacity;
      let freeBytes = capacity.freeBytes;
      const bucketBytes = (): number => kind === 'derived' ? buckets.derivedBytes : buckets.originalBytes;
      const bucketReservedBytes = (): number => kind === 'derived' ? s.mangaDerivedReservedBytes : s.mangaOriginalReservedBytes;
      const bucketBudgetBytes = (): number => kind === 'derived' ? capacity.derivedBudgetBytes : capacity.originalBudgetBytes;
      const overBudget = (): boolean => ordinaryReservation && (
        bucketBytes() + bucketReservedBytes() + bytes + headroom > bucketBudgetBytes() ||
        buckets.ordinaryBytes + s.mangaOrdinaryReservedBytes + bytes + headroom > capacity.cacheBudgetBytes
      );
      const lowSpace = (): boolean => freeBytes < capacity.systemReserveBytes + s.mangaReservedBytes + bytes + headroom;
      for (let retry = 0; retry < 3; retry++) {
        if (retry > 0) {
          snapshot = await ctx.readMangaBudget();
          buckets = snapshot.buckets;
          capacity = snapshot.capacity;
          freeBytes = capacity.freeBytes;
        }
        if (overBudget() || lowSpace()) {
          await ctx.evictMangaCandidates('capacity', undefined, async (): Promise<boolean> => {
            snapshot = await ctx.readMangaBudget();
            buckets = snapshot.buckets;
            capacity = snapshot.capacity;
            freeBytes = capacity.freeBytes;
            return !overBudget() && !lowSpace();
          });
          snapshot = await ctx.readMangaBudget();
          buckets = snapshot.buckets;
          capacity = snapshot.capacity;
          freeBytes = capacity.freeBytes;
        }
        if (snapshot.revision === s.mangaInventoryRevision) break;
        if (retry === 2) throw new Error('MANGA_CACHE_INVENTORY_CHANGED');
      }
      if (overBudget() || lowSpace()) throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
      if (s.closed || ctx.hasMangaEvicting(mangaChapterKey(chapter))) throw new Error('MANGA_CACHE_EVICTING');
      s.mangaReservedBytes += bytes;
      if (ordinaryReservation) {
        s.mangaOrdinaryReservedBytes += bytes;
        if (kind === 'derived') s.mangaDerivedReservedBytes += bytes;
        else s.mangaOriginalReservedBytes += bytes;
      }
    });
  } catch (error) { unpin(); throw error; }
  let released = false;
  return { release: (): void => {
    if (released) return;
    released = true;
    const s = ctx.state;
    s.mangaReservedBytes -= bytes;
    if (ordinaryReservation) {
      s.mangaOrdinaryReservedBytes -= bytes;
      if (kind === 'derived') s.mangaDerivedReservedBytes -= bytes;
      else s.mangaOriginalReservedBytes -= bytes;
    }
    unpin();
  } };
}

export async function maintainMangaStorageOps(
  ctx: ReadingImageStoragePolicyContext,
  reason: MangaStorageReason = 'expiry',
  scope?: MangaStorageScope,
): Promise<void> {
  if (reason === 'expiry') { await maintainMangaExpiryOps(ctx, scope); return; }
  await ctx.enqueueMangaPolicy(async (): Promise<void> => {
    const s = ctx.state;
    if (s.mangaRestoreRequests > 0) return;
    if (s.mangaRestoreBlocked) {
      const pending = await ctx.mangaAuthority()?.pending() ?? [];
      ctx.clearMangaEvicting();
      for (const grant of pending) ctx.setMangaEvicting(mangaChapterKey(grant), grant);
      ctx.clearMangaClaiming(); s.mangaRestoreBlocked = false;
    }
    await ctx.evictMangaCandidates(reason, scope);
    if (scope === undefined) {
      await evictAuxImageCacheOps(ctx, reason);
    }
  });
}

async function evictAuxImageCacheOps(ctx: ReadingImageStoragePolicyContext, reason: MangaStorageReason): Promise<void> {
  const aux = ctx.auxStorage?.();
  const rootDir = ctx.rootDirectory?.();
  const unlink = ctx.unlinkIfPresent;
  if (aux === undefined || !aux.isAttached() || rootDir === undefined || unlink === undefined || ctx.state.closed) {
    return;
  }
  await aux.ensureBackfilled(
    rootDir,
    (): boolean => !ctx.state.closed,
    (): Promise<LegacyPolicySnapshot | undefined> => readLegacyStoragePolicySnapshotOps(ctx.filesDir(), (): boolean => !ctx.state.closed),
    MANGA_CACHE_BUDGET_MAX_BYTES,
    unlink,
  );
  const capacity = await ctx.mangaStorageCapacity();
  const ttlSeconds = ctx.state.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS;
  await aux.evictEntries(
    {
      maxBytes: capacity.cacheBudgetBytes,
      maxAgeMs: reason === 'expiry' ? ttlSeconds * 1000 : undefined,
      nowMs: Date.now(),
    },
    rootDir,
    unlink,
    (relPath: string): boolean => ctx.hasInFlightWrite?.(`${rootDir}/${relPath}`) !== true,
  );
}

async function maintainMangaExpiryOps(ctx: ReadingImageStoragePolicyContext, scope?: MangaStorageScope): Promise<void> {
  await loadStoragePolicyOps(ctx);
  const requestedScope = scope === undefined ? '' : JSON.stringify([scope.sourceId, scope.bookId]);
  const s = ctx.state;
  while (!s.closed) {
    const ttlSeconds = s.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS;
    const previous = s.mangaExpiryTask;
    if (previous !== undefined) {
      const previousTtl = s.mangaExpiryTaskTtlSeconds;
      const previousScope = s.mangaExpiryTaskScope;
      await previous;
      if (previousTtl === (s.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS) &&
        (previousScope.length === 0 || previousScope === requestedScope)) return;
      continue;
    }
    const task = runMangaExpiryOps(ctx, scope, ttlSeconds);
    s.mangaExpiryTask = task;
    s.mangaExpiryTaskTtlSeconds = ttlSeconds;
    s.mangaExpiryTaskScope = requestedScope;
    const finish = (): void => {
      if (s.mangaExpiryTask !== task) return;
      s.mangaExpiryTask = undefined;
      s.mangaExpiryTaskTtlSeconds = undefined;
      s.mangaExpiryTaskScope = '';
    };
    void task.then(finish, finish);
    await task;
    if (ttlSeconds === (s.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS)) return;
  }
}

async function runMangaExpiryOps(
  ctx: ReadingImageStoragePolicyContext,
  scope: MangaStorageScope | undefined,
  ttlSeconds: number,
): Promise<void> {
  await ctx.loadMangaStorageAuthority();
  const s = ctx.state;
  const epoch = s.mangaStorageEpoch;
  const ready = await ctx.enqueueMangaPolicy(async (): Promise<boolean> => {
    if (s.closed || s.mangaRestoreRequests > 0 || epoch !== s.mangaStorageEpoch ||
      ttlSeconds !== (s.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS)) return false;
    if (s.mangaRestoreBlocked) {
      const pending = await ctx.mangaAuthority()?.pending() ?? [];
      ctx.clearMangaEvicting();
      for (const grant of pending) ctx.setMangaEvicting(mangaChapterKey(grant), grant);
      ctx.clearMangaClaiming(); s.mangaRestoreBlocked = false;
    }
    const elapsed = Date.now() - s.mangaLastForegroundCheck;
    return s.mangaLastForegroundCheck === 0 || elapsed < 0 || elapsed >= MANGA_FOREGROUND_CHECK_MS;
  });
  if (!ready || ttlSeconds !== (s.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS)) return;
  await ctx.evictMangaCandidates('expiry', scope, undefined, true);
  if (scope === undefined) {
    await evictAuxImageCacheOps(ctx, 'expiry');
  }
  if (scope === undefined && !s.closed && epoch === s.mangaStorageEpoch && s.mangaRestoreRequests === 0 &&
    ttlSeconds === (s.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS)) {
    s.mangaLastForegroundCheck = Date.now();
  }
}

export async function clearMangaRebuildableCacheOps(
  ctx: ReadingImageStoragePolicyContext,
  scope?: MangaStorageScope,
): Promise<MangaStorageCleanup> {
  await ctx.loadMangaStorageAuthority();
  return ctx.enqueueMangaPolicy(async (): Promise<MangaStorageCleanup> => {
    const s = ctx.state;
    if (s.mangaRestoreRequests > 0 || s.mangaRestoreBlocked || s.closed) {
      return { deletedBytes: 0, deletedFiles: 0 };
    }
    const before = await ctx.mangaInventory();
    await ctx.evictMangaCandidates('clear', scope);
    const aux = ctx.auxStorage?.();
    const rootDir = ctx.rootDirectory?.();
    const unlink = ctx.unlinkIfPresent;
    let auxDeletedBytes = 0;
    let auxDeletedFiles = 0;
    if (aux !== undefined && aux.isAttached() && rootDir !== undefined && unlink !== undefined) {
      const auxResult = await aux.deleteEntries(
        {
          sourceId: scope?.sourceId,
          bookId: scope?.bookId,
          clearAll: scope === undefined,
          includePinned: false,
        },
        rootDir,
        async (absPath: string): Promise<void> => {
          if (await fileIo.access(absPath)) {
            await unlink(absPath);
            auxDeletedFiles += 1;
          }
        },
        (relPath: string): boolean => ctx.hasInFlightWrite?.(`${rootDir}/${relPath}`) !== true,
      );
      auxDeletedBytes = auxResult.freedBytes;
    }
    const after = await ctx.mangaInventory();
    const retained = new Set(after.map(file => file.physicalKey));
    const released = new Set<string>();
    let deletedBytes = 0, deletedFiles = 0;
    for (const file of before) {
      if (scope !== undefined && !file.owners.some(owner => owner.sourceId === scope.sourceId && owner.bookId === scope.bookId)) continue;
      if (await fileIo.access(file.path)) continue;
      deletedFiles += 1;
      if (!retained.has(file.physicalKey) && !released.has(file.physicalKey)) {
        released.add(file.physicalKey); deletedBytes += file.size;
      }
    }
    return {
      deletedBytes: deletedBytes > 0 ? deletedBytes : auxDeletedBytes,
      deletedFiles: deletedFiles > 0 ? deletedFiles : auxDeletedFiles,
    };
  });
}

async function mangaDownloadOwnersOps(
  ctx: ReadingImageStoragePolicyContext,
  sourceId: string,
  bookId: string,
  chapterId: string | undefined,
  epoch: number,
  isCurrent?: () => boolean,
): Promise<MangaStorageChapter[]> {
  assertMangaPolicyCurrentOps(ctx, epoch, isCurrent);
  const authority = ctx.mangaAuthority();
  if (authority === undefined) return [];
  const owners = new Map<string, MangaStorageChapter>();
  for (const file of await ctx.mangaInventory()) for (const owner of file.owners) {
    if (owner.sourceId === sourceId && owner.bookId === bookId && (chapterId === undefined || owner.chapterId === chapterId)) {
      owners.set(mangaChapterKey(owner), owner);
    }
  }
  const downloads: MangaStorageChapter[] = [];
  for (const owner of owners.values()) {
    assertMangaPolicyCurrentOps(ctx, epoch, isCurrent);
    if (await authority.classify(owner) === 'download') downloads.push(owner);
  }
  assertMangaPolicyCurrentOps(ctx, epoch, isCurrent);
  return downloads;
}

export async function listMangaDownloadChaptersOps(
  ctx: ReadingImageStoragePolicyContext,
  sourceId: string,
  bookId: string,
  isCurrent?: () => boolean,
): Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>> {
  assertNonBlankValue(sourceId, 'sourceId'); assertNonBlankValue(bookId, 'bookId');
  const epoch = ctx.state.mangaStorageEpoch;
  await ctx.loadMangaStorageAuthority();
  return ctx.enqueueMangaPolicy(async (): Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>> => {
    const chapters = new Map<string, { sourceId: string; bookId: string; chapterId: string; }>();
    for (const owner of await mangaDownloadOwnersOps(ctx, sourceId, bookId, undefined, epoch, isCurrent)) {
      chapters.set(JSON.stringify([owner.sourceId, owner.bookId, owner.chapterId]), {
        sourceId: owner.sourceId, bookId: owner.bookId, chapterId: owner.chapterId,
      });
    }
    return Array.from(chapters.values());
  });
}

export async function listMangaDownloadVersionsOps(
  ctx: ReadingImageStoragePolicyContext,
  chapter: { sourceId: string; bookId: string; chapterId: string; },
  isCurrent?: () => boolean,
): Promise<string[]> {
  for (const value of [chapter.sourceId, chapter.bookId, chapter.chapterId]) assertNonBlankValue(value, 'manga storage identity');
  const epoch = ctx.state.mangaStorageEpoch;
  await ctx.loadMangaStorageAuthority();
  return ctx.enqueueMangaPolicy(async (): Promise<string[]> => {
    const owners = await mangaDownloadOwnersOps(ctx, chapter.sourceId, chapter.bookId, chapter.chapterId, epoch, isCurrent);
    return owners.map(owner => owner.contentVersion);
  });
}

export async function deleteMangaVersionOps(
  ctx: ReadingImageStoragePolicyContext,
  chapter: MangaStorageChapter,
  isCurrent?: () => boolean,
): Promise<boolean> {
  assertMangaStorageChapter(chapter);
  const epoch = ctx.state.mangaStorageEpoch;
  await ctx.loadMangaStorageAuthority();
  return ctx.enqueueMangaPolicy(async (): Promise<boolean> => {
    assertMangaPolicyCurrentOps(ctx, epoch, isCurrent);
    const authority = ctx.mangaAuthority();
    if (authority === undefined || ctx.state.closed) return false;
    const key = mangaChapterKey(chapter);
    if (ctx.hasMangaBusy(key) || ctx.hasMangaClaiming(key) ||
      ctx.hasBookMutationTail(bookMutationKey(chapter.sourceId, chapter.bookId))) return false;
    const pending = (await authority.pending()).find(grant => mangaChapterKey(grant) === key);
    if (pending !== undefined) {
      return ctx.removeMangaGrant(pending, (): boolean => epoch === ctx.state.mangaStorageEpoch && isCurrent?.() !== false);
    }
    if (ctx.hasMangaEvicting(key)) return false;
    if (ctx.mangaDeletionFiles(chapter, await ctx.mangaInventory()) === undefined ||
      await authority.classify(chapter) !== 'cache') return false;
    assertMangaPolicyCurrentOps(ctx, epoch, isCurrent);
    if (ctx.hasMangaBusy(key) || ctx.hasBookMutationTail(bookMutationKey(chapter.sourceId, chapter.bookId))) return false;
    ctx.addMangaClaiming(key);
    let grant: MangaStorageGrant | undefined;
    try { grant = await authority.claim(chapter); }
    finally { ctx.deleteMangaClaiming(key); }
    if (grant === undefined) return false;
    if (mangaChapterKey(grant) !== key || grant.grantToken.trim().length === 0) throw new Error('invalid manga eviction grant');
    return ctx.removeMangaGrant(grant, (): boolean => epoch === ctx.state.mangaStorageEpoch && isCurrent?.() !== false);
  });
}
