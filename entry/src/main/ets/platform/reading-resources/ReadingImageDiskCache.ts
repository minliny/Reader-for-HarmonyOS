import { readerHostFilesDirectory } from '../../common/diagnostics/ReaderPublicFixtureScope';
import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import type { JsonObject } from '@reader/core-harmony';
import {
  assertReadingOfflineWriteCapacity,
  ReadingOfflineMaterializationError,
} from '../contracts/ReadingOfflineContract';
import {
  BlobFileStore,
  toRelativeBlobPath,
} from './BlobFileStore';
import {
  ReadingImageAuxStorage,
  type AuxImageCacheEvictionResult,
  type ImageCacheAuxBackend,
  type LegacyPolicySnapshot,
} from './ReadingImageAuxStorage';
import {
  CACHE_FORMAT_VERSION,
  LEGACY_CACHE_FORMAT_VERSION,
  MANGA_CACHE_BUDGET_MAX_BYTES,
  MANGA_IDENTITY_METADATA_BYTES,
  TEXT_CACHE_OWNER,
  MAX_READING_IMAGE_BYTES,
  MIN_READING_IMAGE_FREE_RESERVE_BYTES,
  HarmonyReadingImageFreeSpaceProbe,
  type MangaStorageChapter,
  type MangaStorageClass,
  type MangaStorageReason,
  type MangaStorageScope,
  type MangaStorageCleanup,
  type MangaStorageGrant,
  type MangaStoragePolicy,
  type MangaExpiryGuard,
  type MangaStorageAuthority,
  type MangaExternalFile,
  type MangaExternalStorage,
  type MangaWriteReservation,
  type MangaInventoryFile,
  type SharedDownloadStoragePolicy,
  type ReadingTextStorageChapter,
  type ReadingTextStorageImageChapter,
  type ReadingTextStoragePolicy,
  type ReadingImageStorageSummary,
  type ReadingImageCleanupFile,
  type ReadingInventoryFile,
  type ReadingImageCleanupInventory,
  type ReadingImageStorageSnapshot,
  type ReadingImageDigestProof,
  type ReadingImageFreeSpaceProbe,
  type MangaStorageCapacity,
  type MangaStorageBuckets,
  type ReadingImageCacheIdentity,
  type ReadingImageChapterIdentity,
  type ReadingImageChapterManifest,
} from './ReadingImageDiskCacheTypes';
import {
  clearCapturedTextFilesOps,
  finishPendingChapterClearsOps,
  finishPendingClearOps,
  type ReadingImageClearOpsContext,
} from './ReadingImageDiskClearOps';
import {
  captureReadingStorageInventoryOps,
  hasUnattributedReadingStorageFilesOps,
  readingInventoryOps,
  readingStorageBookIndexOps,
  readingStorageCleanupReceiptOps,
  readingStorageSummaryOps,
  type ReadingImageStorageInventoryContext,
} from './ReadingImageStorageInventoryOps';
import {
  clearMangaRebuildableCacheOps,
  configurePolicyOps,
  configureStoragePolicyOps,
  deleteMangaVersionOps,
  listMangaDownloadChaptersOps,
  listMangaDownloadVersionsOps,
  loadStoragePolicyOps,
  maintainMangaStorageOps,
  readLegacyStoragePolicySnapshotOps,
  readPolicyOps,
  reserveExternalWriteOps,
  type ReadingImageStoragePolicyContext,
  type ReadingImageStoragePolicyState,
} from './ReadingImageStoragePolicyOps';
import {
  evictMangaCandidatesOps,
  invalidateMangaBudgetInventoryOps,
  mangaCleanableBytesOps,
  mangaCleanablePhysicalKeysOps,
  mangaDeletionFilesOps,
  mangaInventoryOps,
  mangaBudgetFileRemovedOps,
  readMangaBudgetOps,
  recordMangaBudgetPathOps,
  removeMangaGrantOps,
  trimMangaDownloadDerivedOps,
  type ReadingImageMangaEvictionContext,
  type ReadingImageMangaEvictionState,
} from './ReadingImageMangaEvictionOps';
import {
  assertChapterIdentity,
  assertMangaStorageChapter,
  assertNonBlankValue,
  assertOperationCurrent,
  assertResourceIdentity,
  assertSameChapterIdentity,
  bookHash,
  bookMutationKey,
  computeMangaStorageBuckets,
  computeMangaStorageCapacity,
  containsMangaManifest,
  ensureDirectory,
  hasUnambiguousLegacyResourceIdentity,
  isTextOwnershipManifest,
  legacyBookHash,
  legacyMangaResourceHash,
  legacyResourceHash,
  mangaCacheProfile,
  mangaChapterKey,
  mangaChapterOfIdentity,
  manifestPathForDirectory,
  readDiskManifestIdentity,
  readMangaMetadataBytes,
  readRawResourceBytes,
  readResourceFingerprint,
  readTextManifestIdentity,
  resourceHash,
  sameChapterIdentity,
  sha256Bytes,
  sha256Text,
  validResourceFile,
} from './ReadingImageDiskFsOps';

export type {
  AuxImageCacheEvictionResult,
  ImageCacheAuxBackend,
} from './ReadingImageAuxStorage';

export type {
  MangaStorageChapter,
  MangaStorageClass,
  MangaStorageReason,
  MangaStorageScope,
  MangaStorageCleanup,
  MangaStorageGrant,
  MangaStoragePolicy,
  MangaExpiryGuard,
  MangaStorageAuthority,
  MangaExternalFile,
  MangaExternalStorage,
  MangaWriteReservation,
  SharedDownloadStoragePolicy,
  ReadingTextStorageChapter,
  ReadingTextStorageImageChapter,
  ReadingTextStoragePolicy,
  ReadingImageStorageSummary,
  ReadingImageCleanupFile,
  ReadingImageStorageSnapshot,
  ReadingImageFreeSpaceProbe,
  MangaStorageCapacity,
  ReadingImageCacheIdentity,
  ReadingImageChapterIdentity,
};

/**
 * Durable Host-owned bytes for offline body images.
 *
 * Core continues to own the stable image locator and chapter body. The Host
 * stores only bounded resource bytes plus an exact chapter/content-version
 * manifest. Paths contain SHA-256 identities rather than URLs, cookies, or
 * source credentials. A manifest is published only after every resource file
 * exists, so restart can never mistake a partial range for offline-complete.
 */
export class ReadingImageDiskCache {
  private readonly context: common.UIAbilityContext;
  private readonly freeSpaceProbe: ReadingImageFreeSpaceProbe;
  private readonly blobStore: BlobFileStore = new BlobFileStore();
  private readonly auxStorage: ReadingImageAuxStorage = new ReadingImageAuxStorage();
  // Reuse the platform LRU; this contains no pixels or credentials.
  private readonly verifiedDigests: util.LRUCache<string, ReadingImageDigestProof> = new util.LRUCache<string, ReadingImageDigestProof>(16384);
  private digestProofEpoch: number = 0;
  /**
   * Serializes destructive/constructive mutations for one book identity.
   * A chapter clear or corrupt-resource removal must not race a background
   * prefetch and recreate bytes after the caller has declared them gone.
   * Different books remain independent and still use the two write lanes.
   */
  private readonly bookMutationTails = new Map<string, Promise<void>>();
  private readonly bookClearGenerations = new Map<string, number>();
  private mangaAuthority: MangaStorageAuthority | undefined;
  private mangaAuthorityReady: Promise<void> | undefined;
  private mangaExternal: MangaExternalStorage | undefined;
  private mangaPolicyTail: Promise<void> = Promise.resolve();
  private readonly mangaBusy = new Map<string, number>();
  private readonly mangaEvicting = new Map<string, MangaStorageGrant>();
  private readonly mangaClaiming = new Set<string>();
  private readonly mangaBooks = new Set<string>();
  private readonly verifiedMangaIdentityPaths = new Set<string>();
  private readonly storageState: ReadingImageStoragePolicyState & ReadingImageMangaEvictionState = {
    closed: false,
    configuredCacheLimitBytes: undefined,
    configuredCleanupTtlSeconds: undefined,
    storagePolicyReady: undefined,
    mangaExpiryTask: undefined,
    mangaExpiryTaskTtlSeconds: undefined,
    mangaExpiryTaskScope: '',
    mangaLastForegroundCheck: 0,
    mangaStorageEpoch: 0,
    mangaBudgetInventory: undefined,
    mangaInventoryRevision: 0,
    mangaRestoreRequests: 0,
    mangaRestoreBlocked: false,
    mangaReservedBytes: 0,
    mangaOrdinaryReservedBytes: 0,
    mangaOriginalReservedBytes: 0,
    mangaDerivedReservedBytes: 0,
    inFlightWriteRevision: 0,
  };

  constructor(
    context: common.UIAbilityContext,
    freeSpaceProbe: ReadingImageFreeSpaceProbe = new HarmonyReadingImageFreeSpaceProbe(),
  ) {
    this.context = context;
    this.freeSpaceProbe = freeSpaceProbe;
  }

  attachAuxBackend(backend: ImageCacheAuxBackend): void {
    this.auxStorage.attach(backend);
  }

  detachAuxBackend(backend?: ImageCacheAuxBackend): void {
    this.auxStorage.detach(backend);
  }

  async ensureAuxBackfilled(): Promise<void> {
    if (!this.auxStorage.isAttached() || this.storageState.closed) {
      return;
    }
    const rootDir = this.rootDirectory();
    await this.auxStorage.ensureBackfilled(
      rootDir,
      (): boolean => !this.storageState.closed,
      (): Promise<LegacyPolicySnapshot | undefined> =>
        readLegacyStoragePolicySnapshotOps(this.context.filesDir, (): boolean => !this.storageState.closed),
      MANGA_CACHE_BUDGET_MAX_BYTES,
      (absPath: string): Promise<void> => this.unlinkIfPresent(absPath),
      (relPath: string): boolean => !this.blobStore.hasInFlightWrite(`${rootDir}/${relPath}`),
    );
  }

  async evictAuxImageCache(params: {
    maxBytes?: number;
    maxEntries?: number;
    maxAgeMs?: number;
    nowMs?: number;
  } = {}): Promise<AuxImageCacheEvictionResult> {
    if (!this.auxStorage.isAttached() || this.storageState.closed) {
      return { removedCount: 0, freedBytes: 0, evictedBlobPaths: [], remainingBytes: 0, remainingEntries: 0 };
    }
    const rootDir = this.rootDirectory();
    return this.auxStorage.evictEntries(
      params,
      rootDir,
      (absPath: string): Promise<void> => this.unlinkIfPresent(absPath),
      (relPath: string): boolean => !this.blobStore.hasInFlightWrite(`${rootDir}/${relPath}`),
    );
  }

  async auxImageCacheStats(): Promise<JsonObject | undefined> {
    if (!this.auxStorage.isAttached() || this.storageState.closed) {
      return undefined;
    }
    return this.auxStorage.stats();
  }

  setMangaStorageAuthority(authority: MangaStorageAuthority): void {
    this.mangaAuthority = authority;
    this.mangaAuthorityReady = undefined;
    void this.loadMangaStorageAuthority().catch((): void => {});
  }

  private async loadMangaStorageAuthority(): Promise<void> {
    const authority = this.mangaAuthority;
    if (authority === undefined) return;
    if (this.mangaAuthorityReady === undefined) {
      this.mangaAuthorityReady = this.enqueueMangaPolicy(async (): Promise<void> => {
        const pending = await authority.pending();
        if (this.mangaAuthority !== authority || this.storageState.closed) return;
        for (const grant of pending) this.mangaEvicting.set(mangaChapterKey(grant), grant);
      });
    }
    const work = this.mangaAuthorityReady;
    try { await work; }
    catch (error) {
      if (this.mangaAuthorityReady === work) this.mangaAuthorityReady = undefined;
      throw error;
    }
  }
  setMangaExternalStorage(storage: MangaExternalStorage): void {
    this.mangaExternal = storage;
    this.invalidateMangaBudgetInventory();
  }

  /** The Runtime invalidates content work and drains display writes first.
   * Serialize the Core restore with physical eviction, then replace local
   * tombstones using the resulting authority even when the restore failed. */
  async withMangaStorageRestore<T>(restore: () => Promise<T>): Promise<T> {
    this.storageState.mangaRestoreRequests += 1;
    this.storageState.mangaStorageEpoch += 1;
    this.invalidateMangaBudgetInventory();
    try {
      return await this.enqueueMangaPolicy(async (): Promise<T> => {
        await Promise.all(Array.from(this.bookMutationTails.values()).map(task => task.catch((): void => {})));
        let restored = false;
        try {
          const value = await restore();
          restored = true;
          return value;
        } finally {
          this.storageState.mangaRestoreBlocked = true;
          try {
            const pending = await this.mangaAuthority?.pending() ?? [];
            this.mangaEvicting.clear();
            for (const grant of pending) this.mangaEvicting.set(mangaChapterKey(grant), grant);
            this.mangaClaiming.clear(); this.storageState.mangaRestoreBlocked = false;
          } catch (error) {
            // Keep admission blocked until maintenance reconciles Core's
            // pending set. Preserve an earlier restore error for its owner.
            if (restored) throw error;
          }
        }
      });
    } finally { this.storageState.mangaRestoreRequests -= 1; }
  }

  /** Keep the current and two recent chapters pinned for the reading session. */
  pinMangaChapter(chapter: MangaStorageChapter): () => void {
    assertMangaStorageChapter(chapter);
    const key = mangaChapterKey(chapter);
    if (this.storageState.mangaRestoreRequests > 0 || this.storageState.mangaRestoreBlocked) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
    if (this.storageState.closed || this.mangaEvicting.has(key) || this.mangaClaiming.has(key)) throw new Error('MANGA_CACHE_EVICTING');
    this.mangaBooks.add(bookMutationKey(chapter.sourceId, chapter.bookId));
    this.mangaBusy.set(key, (this.mangaBusy.get(key) ?? 0) + 1);
    let released = false;
    return (): void => {
      if (released) return;
      released = true;
      const count = (this.mangaBusy.get(key) ?? 1) - 1;
      if (count === 0) this.mangaBusy.delete(key); else this.mangaBusy.set(key, count);
    };
  }

  private inventoryOpsContext(): ReadingImageStorageInventoryContext {
    return {
      filesDir: (): string => this.context.filesDir,
      rootDirectory: (): string => this.rootDirectory(),
      legacyRootDirectory: (): string => this.legacyRootDirectory(),
      isClosed: (): boolean => this.storageState.closed,
      inFlightWriteRevision: (): number => this.storageState.inFlightWriteRevision,
      hasInFlightWrite: (path: string): boolean => this.blobStore.hasInFlightWrite(path),
      hasBookMutationTail: (bookKey: string): boolean => this.bookMutationTails.has(bookKey),
      loadMangaStorageAuthority: (): Promise<void> => this.loadMangaStorageAuthority(),
      mangaAuthority: (): MangaStorageAuthority | undefined => this.mangaAuthority,
      mangaInventory: (): Promise<MangaInventoryFile[]> => this.mangaInventory(),
      mangaCleanablePhysicalKeys: (files: MangaInventoryFile[]): Promise<Set<string>> => this.mangaCleanablePhysicalKeys(files),
      mangaStorageCapacity: (): Promise<MangaStorageCapacity> => this.mangaStorageCapacity(),
      mangaPhysicalKey: (stat: fileIo.Stat): string => this.mangaPhysicalKey(stat),
      ordinalChapterDirectory: (id): Promise<string> => this.ordinalChapterDirectory({ ...id }),
      legacyChapterDirectory: (id): Promise<string> => this.legacyChapterDirectory({ ...id }),
    };
  }

  private policyOpsContext(): ReadingImageStoragePolicyContext {
    return {
      filesDir: (): string => this.context.filesDir,
      state: this.storageState,
      mangaAuthority: (): MangaStorageAuthority | undefined => this.mangaAuthority,
      pinMangaChapter: (chapter: MangaStorageChapter): () => void => this.pinMangaChapter(chapter),
      loadMangaStorageAuthority: (): Promise<void> => this.loadMangaStorageAuthority(),
      enqueueMangaPolicy: <T>(operation: () => Promise<T>): Promise<T> => this.enqueueMangaPolicy(operation),
      hasMangaBusy: (key: string): boolean => this.mangaBusy.has(key),
      hasMangaEvicting: (key: string): boolean => this.mangaEvicting.has(key),
      setMangaEvicting: (key: string, grant: MangaStorageGrant): void => { this.mangaEvicting.set(key, grant); },
      clearMangaEvicting: (): void => { this.mangaEvicting.clear(); },
      hasMangaClaiming: (key: string): boolean => this.mangaClaiming.has(key),
      addMangaClaiming: (key: string): void => { this.mangaClaiming.add(key); },
      deleteMangaClaiming: (key: string): void => { this.mangaClaiming.delete(key); },
      clearMangaClaiming: (): void => { this.mangaClaiming.clear(); },
      hasBookMutationTail: (bookKey: string): boolean => this.bookMutationTails.has(bookKey),
      mangaInventory: (): Promise<MangaInventoryFile[]> => this.mangaInventory(),
      readMangaBudget: () => this.readMangaBudget(),
      mangaStorageCapacity: (): Promise<MangaStorageCapacity> => this.mangaStorageCapacity(),
      evictMangaCandidates: (reason, scope, enough, batched): Promise<void> =>
        this.evictMangaCandidates(reason, scope, enough, batched),
      mangaDeletionFiles: (chapter: MangaStorageChapter, files: MangaInventoryFile[]): MangaInventoryFile[] | undefined =>
        this.mangaDeletionFiles(chapter, files),
      removeMangaGrant: (grant: MangaStorageGrant, isCurrent?: () => boolean): Promise<boolean> =>
        this.removeMangaGrant(grant, isCurrent),
      writeAtomicBytes: (path: string, bytes: Uint8Array): Promise<void> => this.writeAtomicBytes(path, bytes),
      auxStorage: (): ReadingImageAuxStorage => this.auxStorage,
      rootDirectory: (): string => this.rootDirectory(),
      unlinkIfPresent: (path: string): Promise<void> => this.unlinkIfPresent(path),
      hasInFlightWrite: (path: string): boolean => this.blobStore.hasInFlightWrite(path),
    };
  }

  private evictionOpsContext(): ReadingImageMangaEvictionContext {
    return {
      filesDir: (): string => this.context.filesDir,
      rootDirectory: (): string => this.rootDirectory(),
      legacyRootDirectory: (): string => this.legacyRootDirectory(),
      state: this.storageState,
      mangaAuthority: (): MangaStorageAuthority | undefined => this.mangaAuthority,
      mangaExternal: (): MangaExternalStorage | undefined => this.mangaExternal,
      mangaPhysicalKey: (stat: fileIo.Stat): string => this.mangaPhysicalKey(stat),
      mangaStorageCapacity: (): Promise<MangaStorageCapacity> => this.mangaStorageCapacity(),
      enqueueMangaPolicy: <T>(operation: () => Promise<T>): Promise<T> => this.enqueueMangaPolicy(operation),
      enqueueBookMutation: (key: string, work: () => Promise<void>): Promise<void> => this.enqueueBookMutation(key, work),
      hasInFlightWrite: (path: string): boolean => this.blobStore.hasInFlightWrite(path),
      hasBookMutationTail: (bookKey: string): boolean => this.bookMutationTails.has(bookKey),
      hasMangaBusy: (key: string): boolean => this.mangaBusy.has(key),
      hasMangaEvicting: (key: string): boolean => this.mangaEvicting.has(key),
      getMangaEvicting: (key: string): MangaStorageGrant | undefined => this.mangaEvicting.get(key),
      setMangaEvicting: (key: string, grant: MangaStorageGrant): void => { this.mangaEvicting.set(key, grant); },
      deleteMangaEvicting: (key: string): void => { this.mangaEvicting.delete(key); },
      snapshotMangaEvicting: (): Array<[string, MangaStorageGrant]> => Array.from(this.mangaEvicting.entries()),
      hasMangaClaiming: (key: string): boolean => this.mangaClaiming.has(key),
      addMangaClaiming: (key: string): void => { this.mangaClaiming.add(key); },
      deleteMangaClaiming: (key: string): void => { this.mangaClaiming.delete(key); },
      removeVerifiedDigest: (path: string): void => { this.verifiedDigests.remove(path); },
      unlinkIfPresent: (path: string): Promise<void> => this.unlinkIfPresent(path),
      deleteAuxCachePaths: async (absPaths: string[]): Promise<void> => {
        if (!this.auxStorage.isAttached()) return;
        const rootDir = this.rootDirectory();
        const relPaths: string[] = [];
        for (const absPath of absPaths) {
          const relPath = toRelativeBlobPath(rootDir, absPath);
          if (relPath !== undefined) relPaths.push(relPath);
        }
        if (relPaths.length > 0) {
          await this.auxStorage.syncDeleteKeys(relPaths);
        }
      },
    };
  }

  async reserveExternalWrite(
    chapter: MangaStorageChapter,
    bytes: number,
    priority: 'foreground' | 'background' = 'foreground',
    kind: 'original' | 'derived' = 'original',
  ): Promise<MangaWriteReservation> {
    return reserveExternalWriteOps(this.policyOpsContext(), chapter, bytes, priority, kind);
  }

  async maintainMangaStorage(reason: MangaStorageReason = 'expiry', scope?: MangaStorageScope): Promise<void> {
    return maintainMangaStorageOps(this.policyOpsContext(), reason, scope);
  }

  async mangaStorageUsage(): Promise<{ ordinaryBytes: number; reservedBytes: number; }> {
    const inventory = await this.mangaInventory();
    return { ordinaryBytes: (await computeMangaStorageBuckets(this.mangaAuthority, inventory)).ordinaryBytes,
      reservedBytes: this.storageState.mangaReservedBytes };
  }

  async mangaStorageSummary(): Promise<{
    totalBytes: number; retainedBytes: number; automaticBytes: number;
    cleanableBytes: number; availableBytes: number;
  }> {
    const inventory = await this.mangaInventory();
    const buckets = await computeMangaStorageBuckets(this.mangaAuthority, inventory);
    const capacity = await this.mangaStorageCapacity();
    const cleanableBytes = await mangaCleanableBytesOps(this.evictionOpsContext(), inventory);
    return {
      totalBytes: buckets.downloadBytes + buckets.ordinaryBytes,
      retainedBytes: buckets.downloadBytes,
      automaticBytes: buckets.ordinaryBytes,
      cleanableBytes,
      availableBytes: capacity.freeBytes,
    };
  }

  async configureStoragePolicy(limitMb: number, cleanupAfterDays: number): Promise<void> {
    return configureStoragePolicyOps(this.policyOpsContext(), limitMb, cleanupAfterDays);
  }

  async readPolicy(): Promise<SharedDownloadStoragePolicy> {
    return readPolicyOps(this.policyOpsContext());
  }

  async configurePolicy(policy: SharedDownloadStoragePolicy): Promise<SharedDownloadStoragePolicy> {
    return configurePolicyOps(this.policyOpsContext(), policy);
  }

  async captureReadingStorageInventory(): Promise<ReadingImageStorageSnapshot> {
    return captureReadingStorageInventoryOps(this.inventoryOpsContext());
  }

  isReadingStorageInventoryCurrent(snapshot: ReadingImageStorageSnapshot): boolean {
    return !this.storageState.closed && snapshot.writeRevision === this.storageState.inFlightWriteRevision;
  }

  async readingStorageSummary(snapshot: ReadingImageStorageSnapshot,
    textPolicy: (chapter: ReadingTextStorageChapter) => ReadingTextStoragePolicy | undefined): Promise<ReadingImageStorageSummary> {
    return readingStorageSummaryOps(this.inventoryOpsContext(), snapshot, textPolicy);
  }

  async readingStorageBookIndex(snapshot: ReadingImageStorageSnapshot): Promise<Map<string, number | undefined>> {
    return readingStorageBookIndexOps(this.inventoryOpsContext(), snapshot);
  }

  hasUnattributedReadingStorageFiles(snapshot: ReadingImageStorageSnapshot): boolean {
    return hasUnattributedReadingStorageFilesOps(this.inventoryOpsContext(), snapshot);
  }

  async readingStorageCleanupReceipt(before: ReadingImageCleanupInventory): Promise<MangaStorageCleanup> {
    return readingStorageCleanupReceiptOps(this.inventoryOpsContext(), before);
  }

  private async readingInventory(): Promise<ReadingInventoryFile[]> {
    return readingInventoryOps(this.inventoryOpsContext());
  }

  async clearMangaRebuildableCache(scope?: MangaStorageScope): Promise<MangaStorageCleanup> {
    return clearMangaRebuildableCacheOps(this.policyOpsContext(), scope);
  }

  async mangaStorageCapacity(): Promise<MangaStorageCapacity> {
    return this.mangaStorageCapacityForPath(readerHostFilesDirectory(this.context.filesDir));
  }

  private async mangaStorageCapacityForPath(directory: string): Promise<MangaStorageCapacity> {
    await loadStoragePolicyOps(this.policyOpsContext());
    return computeMangaStorageCapacity(this.freeSpaceProbe, directory, this.storageState.configuredCacheLimitBytes);
  }

  async clearMangaDerivedCache(scope?: MangaStorageScope): Promise<void> {
    await this.loadMangaStorageAuthority();
    await this.enqueueMangaPolicy(async (): Promise<void> => {
      if (this.storageState.mangaRestoreRequests > 0 || this.storageState.mangaRestoreBlocked || this.storageState.closed) return;
      await trimMangaDownloadDerivedOps(this.evictionOpsContext(), 'clear', scope);
    });
  }

  async listMangaDownloadChapters(
    sourceId: string,
    bookId: string,
    isCurrent?: () => boolean,
  ): Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>> {
    return listMangaDownloadChaptersOps(this.policyOpsContext(), sourceId, bookId, isCurrent);
  }

  async listMangaDownloadVersions(
    chapter: { sourceId: string; bookId: string; chapterId: string; },
    isCurrent?: () => boolean,
  ): Promise<string[]> {
    return listMangaDownloadVersionsOps(this.policyOpsContext(), chapter, isCurrent);
  }

  async deleteMangaVersion(chapter: MangaStorageChapter, isCurrent?: () => boolean): Promise<boolean> {
    return deleteMangaVersionOps(this.policyOpsContext(), chapter, isCurrent);
  }

  private enqueueMangaPolicy<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.mangaPolicyTail.catch((): void => {}).then(operation);
    this.mangaPolicyTail = task.then((): void => {}, (): void => {});
    return task;
  }

  private async mangaInventory(): Promise<MangaInventoryFile[]> {
    return mangaInventoryOps(this.evictionOpsContext());
  }

  private async readMangaBudget(): Promise<{ buckets: MangaStorageBuckets; capacity: MangaStorageCapacity; revision: number }> {
    return readMangaBudgetOps(this.evictionOpsContext());
  }

  private invalidateMangaBudgetInventory(): void {
    invalidateMangaBudgetInventoryOps(this.evictionOpsContext());
  }

  async recordMangaDisplayPublication(files?: MangaExternalFile[]): Promise<void> {
    if (files === undefined) { this.invalidateMangaBudgetInventory(); return; }
    for (const file of files) await recordMangaBudgetPathOps(this.evictionOpsContext(), file.path, file.owners, true);
  }

  private mangaPhysicalKey(stat: fileIo.Stat): string {
    return `${readerHostFilesDirectory(this.context.filesDir)}:${stat.ino}`;
  }

  private async evictMangaCandidates(reason: MangaStorageReason, scope?: MangaStorageScope, enough?: () => Promise<boolean>, batched: boolean = false): Promise<void> {
    return evictMangaCandidatesOps(this.evictionOpsContext(), reason, scope, enough, batched);
  }

  private async mangaCleanablePhysicalKeys(files: MangaInventoryFile[]): Promise<Set<string>> {
    return mangaCleanablePhysicalKeysOps(this.evictionOpsContext(), files);
  }

  private mangaDeletionFiles(chapter: MangaStorageChapter, files: MangaInventoryFile[]): MangaInventoryFile[] | undefined {
    return mangaDeletionFilesOps(this.evictionOpsContext(), chapter, files);
  }

  private async removeMangaGrant(grant: MangaStorageGrant, isCurrent?: () => boolean): Promise<boolean> {
    return removeMangaGrantOps(this.evictionOpsContext(), grant, isCurrent);
  }

  /** Capture before a network request; a later clear/close cannot admit its bytes. */
  captureValidity(sourceId: string, bookId: string, isCurrent?: () => boolean): () => boolean {
    const key = bookMutationKey(sourceId, bookId);
    const generation = this.bookClearGenerations.get(key) ?? 0;
    const mangaEpoch = this.storageState.mangaStorageEpoch;
    return (): boolean => !this.storageState.closed && (this.bookClearGenerations.get(key) ?? 0) === generation &&
      (!this.mangaBooks.has(key) || (mangaEpoch === this.storageState.mangaStorageEpoch && this.storageState.mangaRestoreRequests === 0 && !this.storageState.mangaRestoreBlocked)) &&
      (isCurrent === undefined || isCurrent());
  }

  close(): void {
    this.storageState.closed = true;
    this.verifiedMangaIdentityPaths.clear();
    this.trimVerifiedDigests();
    this.invalidateMangaBudgetInventory();
  }

  trimVerifiedDigests(): void {
    this.digestProofEpoch++;
    this.verifiedDigests.clear();
  }

  private async loadTextResource(
    identity: ReadingImageCacheIdentity,
    isCurrent: () => boolean = this.captureValidity(identity.sourceId, identity.bookId),
  ): Promise<Uint8Array | undefined> {
    assertResourceIdentity(identity);
    const requestedIdentity: ReadingImageCacheIdentity = { ...identity };
    let result: Uint8Array | undefined;
    await this.enqueueBookMutation(bookMutationKey(identity.sourceId, identity.bookId), async (): Promise<void> => {
      assertOperationCurrent(isCurrent);
      await this.finishPendingClear(requestedIdentity.sourceId, requestedIdentity.bookId);
      const path = await this.resourcePath(requestedIdentity);
      const legacyRevocation = `${await this.clearMarkerPath(requestedIdentity.sourceId, requestedIdentity.bookId)}.legacy-revoked`;
      // An old clear cannot delete unidentifiable bytes, but it also cannot
      // admit them again. Fresh text writes carry their own exact ownership.
      if (!(await fileIo.access(legacyRevocation)) || await this.ownsTextResource(requestedIdentity)) {
        result = await readRawResourceBytes(path, isCurrent);
      }
      if (result === undefined && hasUnambiguousLegacyResourceIdentity(requestedIdentity) &&
        !(await fileIo.access(legacyRevocation))) {
        // A legacy ordinal alone is never evidence. Only its exact manifest
        // identity/version and listed resource hash authorize byte migration.
        const directory = await this.legacyChapterDirectory(requestedIdentity);
        const manifest = await this.readValidManifest(directory, LEGACY_CACHE_FORMAT_VERSION);
        const hash = await legacyResourceHash(requestedIdentity);
        if (manifest !== undefined && sameChapterIdentity(manifest, requestedIdentity) &&
          manifest.resourceHashes.indexOf(hash) >= 0) {
          result = await readRawResourceBytes(`${directory}/${hash}.bin`, isCurrent);
          if (result !== undefined) {
            const target = await this.chapterDirectory(requestedIdentity);
            await ensureDirectory(target);
            await this.assertWriteCapacity(target, result.byteLength);
            await this.recordTextResourceOwnership(requestedIdentity, isCurrent);
            await this.writeAtomicBytes(path, result, isCurrent);
          }
        }
      }
      assertOperationCurrent(isCurrent);
      if (result !== undefined && this.auxStorage.isAttached()) {
        await this.recordAuxCacheHit(requestedIdentity, path, result, false);
        assertOperationCurrent(isCurrent);
      }
    });
    return result;
  }

  async loadResource(
    identity: ReadingImageCacheIdentity,
    isCurrent: () => boolean = this.captureValidity(identity.sourceId, identity.bookId),
  ): Promise<Uint8Array | undefined> {
    if (mangaChapterOfIdentity(identity) === undefined && identity.mangaDecodeRevision === undefined)
      return this.loadTextResource(identity, isCurrent);
    assertResourceIdentity(identity);
    const requestedIdentity: ReadingImageCacheIdentity = { ...identity };
    const unpin = this.beginMangaOperation(requestedIdentity);
    let result: Uint8Array | undefined;
    let migrationBytes: Uint8Array | undefined;
    try {
      await this.assertMangaAdmission(requestedIdentity);
      await this.enqueueBookMutation(bookMutationKey(identity.sourceId, identity.bookId), async (): Promise<void> => {
        assertOperationCurrent(isCurrent);
        await this.finishPendingClear(requestedIdentity.sourceId, requestedIdentity.bookId);
        const directory = await this.chapterDirectory(requestedIdentity);
        const path = await this.resourcePath(requestedIdentity);
        result = await this.readMangaResourceBytes(requestedIdentity, directory, path, isCurrent);
        const oldDirectory = await this.ordinalChapterDirectory(requestedIdentity);
        if (result === undefined && directory !== oldDirectory) {
          const manifest = await this.readValidManifest(oldDirectory, CACHE_FORMAT_VERSION,
            mangaCacheProfile(requestedIdentity.mangaDecodeRevision), isCurrent, true);
          const hash = await resourceHash(requestedIdentity);
          if (manifest !== undefined && sameChapterIdentity(manifest, requestedIdentity) &&
            manifest.manga === true && manifest.resourceHashes.indexOf(hash) >= 0) {
            result = await this.readMangaResourceBytes(requestedIdentity, oldDirectory, `${oldDirectory}/${hash}.bin`, isCurrent);
            if (result !== undefined) migrationBytes = result;
          }
        }
        if (result === undefined && mangaCacheProfile(requestedIdentity.mangaDecodeRevision) !== undefined &&
          (await validResourceFile(`${directory}/${await legacyMangaResourceHash(requestedIdentity)}.bin`) ||
            await validResourceFile(`${oldDirectory}/${await legacyMangaResourceHash(requestedIdentity)}.bin`))) {
          assertOperationCurrent(isCurrent); throw new Error('READING_IMAGE_REPROCESS_REQUIRED');
        }
        const legacyRevocation = `${await this.clearMarkerPath(requestedIdentity.sourceId, requestedIdentity.bookId)}.legacy-revoked`;
        if (result === undefined && hasUnambiguousLegacyResourceIdentity(requestedIdentity) && !(await fileIo.access(legacyRevocation))) {
          const legacy = await this.legacyChapterDirectory(requestedIdentity);
          const manifest = await this.readValidManifest(legacy, LEGACY_CACHE_FORMAT_VERSION);
          const hash = await legacyResourceHash(requestedIdentity);
          if (manifest !== undefined && sameChapterIdentity(manifest, requestedIdentity) && manifest.resourceHashes.indexOf(hash) >= 0) {
            result = await readRawResourceBytes(`${legacy}/${hash}.bin`, isCurrent);
            if (result !== undefined) {
              await ensureDirectory(directory); await this.assertWriteCapacity(directory, result.byteLength);
              await this.writeAtomicBytes(path, result, isCurrent);
            }
          }
        }
        assertOperationCurrent(isCurrent);
      });
      if (migrationBytes !== undefined) await this.migrateMangaResource(requestedIdentity,
        await this.resourcePath(requestedIdentity), migrationBytes, isCurrent);
      if (result !== undefined && this.auxStorage.isAttached()) {
        const resourcePath = await this.resourcePath(requestedIdentity);
        await this.enqueueBookMutation(bookMutationKey(identity.sourceId, identity.bookId), async (): Promise<void> => {
          assertOperationCurrent(isCurrent);
          if (await fileIo.access(resourcePath)) {
            await this.recordAuxCacheHit(requestedIdentity, resourcePath, result as Uint8Array, true);
          }
          assertOperationCurrent(isCurrent);
        });
      }
      assertOperationCurrent(isCurrent);
    } finally { unpin(); }
    return result;
  }

  private async recordAuxCacheHit(
    identity: ReadingImageCacheIdentity,
    path: string,
    bytes: Uint8Array,
    pinned: boolean,
  ): Promise<void> {
    if (!this.auxStorage.isAttached()) return;
    const rootDir = this.rootDirectory();
    const relPath = toRelativeBlobPath(rootDir, path);
    if (relPath === undefined) return;
    const contentHash = await sha256Bytes(bytes);
    await this.auxStorage.syncHit(
      {
        cacheKey: relPath,
        url: identity.imageUrl,
        sourceId: identity.sourceId,
        bookId: identity.bookId,
        chapterIndex: identity.chapterIndex,
        contentHash,
        relativeBlobPath: relPath,
        byteSize: bytes.byteLength,
        pinned,
      },
      rootDir,
      (absPath: string): Promise<void> => this.unlinkIfPresent(absPath),
    );
  }

  private beginMangaOperation(identity: ReadingImageChapterIdentity): () => void {
    if (identity.mangaDecodeRevision !== undefined) this.mangaBooks.add(bookMutationKey(identity.sourceId, identity.bookId));
    const chapter = mangaChapterOfIdentity(identity);
    return chapter === undefined ? (): void => {} : this.pinMangaChapter(chapter);
  }

  private async assertMangaAdmission(identity: ReadingImageChapterIdentity): Promise<void> {
    const chapter = mangaChapterOfIdentity(identity);
    if (chapter === undefined) return;
    await this.loadMangaStorageAuthority();
    if (this.storageState.mangaRestoreRequests > 0 || this.storageState.mangaRestoreBlocked) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
    if (this.mangaEvicting.has(mangaChapterKey(chapter))) throw new Error('MANGA_CACHE_EVICTING');
  }

  private async readMangaResourceBytes(identity: ReadingImageCacheIdentity, directory: string, path: string,
    isCurrent: () => boolean): Promise<Uint8Array | undefined> {
    if (identity.resourceRef !== undefined && await validResourceFile(path)) {
      const hash = await resourceHash(identity);
      const manifest = await readDiskManifestIdentity(directory, CACHE_FORMAT_VERSION, isCurrent, mangaCacheProfile(identity.mangaDecodeRevision), true);
      const partialDigest = `${path}.sha256`;
      let expected: string | undefined;
      if (manifest !== undefined && sameChapterIdentity(manifest, identity) && manifest.manga === true && manifest.resourceHashes.indexOf(hash) >= 0) {
        expected = manifest.resourceDigests?.[hash];
      } else if (await fileIo.access(partialDigest)) {
        expected = util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(await readMangaMetadataBytes(partialDigest, 64, isCurrent));
      }
      if (expected !== undefined) {
        if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('MANGA_CACHE_RESOURCE_CORRUPT');
        const proofEpoch = this.digestProofEpoch;
        const bytes = await this.readVerifiedResourceBytes(path, expected, await readResourceFingerprint(path), proofEpoch, isCurrent);
        if (bytes === undefined) throw new Error('MANGA_CACHE_RESOURCE_CORRUPT');
        return bytes;
      }
      if (manifest?.manga === true && expected === undefined) throw new Error('MANGA_CACHE_RESOURCE_CORRUPT');
    }
    return readRawResourceBytes(path, isCurrent);
  }

  private async migrateMangaResource(identity: ReadingImageCacheIdentity, path: string, bytes: Uint8Array, valid: () => boolean): Promise<void> {
    const chapter = mangaChapterOfIdentity(identity);
    const reservation = chapter === undefined ? undefined : await this.reserveExternalWrite(chapter, bytes.byteLength + this.mangaIdentityBytes(chapter).byteLength + 64, identity.priority);
    try {
      await this.enqueueBookMutation(bookMutationKey(identity.sourceId, identity.bookId), async (): Promise<void> => {
      const directory = await this.chapterDirectory(identity); await ensureDirectory(directory);
      if (chapter !== undefined) {
        await this.ensureMangaIdentityWritten(directory, chapter, valid);
      }
      await this.assertWriteCapacity(directory, bytes.byteLength, chapter !== undefined); await this.writeAtomicBytes(path, bytes, valid, chapter);
      await this.writeAtomicBytes(`${path}.sha256`, new util.TextEncoder().encodeInto(await sha256Bytes(bytes)), valid, chapter);
      });
    } finally { reservation?.release(); }
  }

  private async ensureMangaIdentityWritten(
    directory: string,
    chapter: MangaStorageChapter,
    isCurrent: () => boolean,
  ): Promise<void> {
    const identityPath = `${directory}/manga-identity.json`;
    if (this.verifiedMangaIdentityPaths.has(identityPath)) return;
    let validExisting = false;
    if (await fileIo.access(identityPath)) {
      try {
        const raw = await readMangaMetadataBytes(identityPath, MANGA_IDENTITY_METADATA_BYTES, isCurrent);
        const value = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(raw)) as MangaStorageChapter;
        assertMangaStorageChapter(value);
        validExisting = value.sourceId === chapter.sourceId && value.bookId === chapter.bookId &&
          value.chapterId === chapter.chapterId && value.contentVersion === chapter.contentVersion;
      } catch (_) {
        validExisting = false;
      }
    }
    if (!validExisting) {
      await this.writeAtomicBytes(identityPath, this.mangaIdentityBytes(chapter), isCurrent, chapter);
    }
    this.verifiedMangaIdentityPaths.add(identityPath);
  }

  private mangaIdentityBytes(chapter: MangaStorageChapter): Uint8Array {
    return new util.TextEncoder().encodeInto(JSON.stringify(chapter));
  }

  async storeResource(
    identity: ReadingImageCacheIdentity,
    bytes: Uint8Array,
    isCurrent: () => boolean = this.captureValidity(identity.sourceId, identity.bookId),
  ): Promise<void> {
    assertResourceIdentity(identity);
    if (bytes.length === 0 || bytes.length > MAX_READING_IMAGE_BYTES) {
      throw new Error(`offline reading image must contain 1..${MAX_READING_IMAGE_BYTES} bytes`);
    }
    const requestedIdentity: ReadingImageCacheIdentity = { ...identity };
    const payload = bytes.slice();
    const chapter = mangaChapterOfIdentity(requestedIdentity);
    const identityBytes = chapter === undefined ? undefined : this.mangaIdentityBytes(chapter);
    const reservation = chapter === undefined ? undefined : await this.reserveExternalWrite(chapter,
      payload.byteLength + (identityBytes?.byteLength ?? 0) + 64, identity.priority);
    const unpin = chapter === undefined ? this.beginMangaOperation(requestedIdentity) : (): void => {};
    try { await this.enqueueBookMutation(bookMutationKey(identity.sourceId, identity.bookId), async (): Promise<void> => {
      assertOperationCurrent(isCurrent);
      await this.finishPendingClear(requestedIdentity.sourceId, requestedIdentity.bookId);
      const directory = await this.chapterDirectory(requestedIdentity);
      await ensureDirectory(directory);
      if (chapter === undefined && requestedIdentity.mangaDecodeRevision === undefined)
        await this.recordTextResourceOwnership(requestedIdentity, isCurrent);
      if (chapter !== undefined) {
        await this.ensureMangaIdentityWritten(directory, chapter, isCurrent);
      }
      await this.assertWriteCapacity(directory, payload.byteLength, chapter !== undefined);
      const path = await this.resourcePath(requestedIdentity);
      await this.writeAtomicBytes(path, payload, isCurrent, chapter);
      let digest: string | undefined;
      if (chapter !== undefined) {
        digest = await sha256Bytes(payload);
        await this.writeAtomicBytes(`${path}.sha256`, new util.TextEncoder().encodeInto(digest), isCurrent, chapter);
        const fingerprint = await readResourceFingerprint(path);
        if (fingerprint !== undefined) this.verifiedDigests.put(path, { fingerprint, digest });
      }
      if (this.auxStorage.isAttached()) {
        const rootDir = this.rootDirectory();
        const relPath = toRelativeBlobPath(rootDir, path);
        if (relPath !== undefined) {
          const contentHash = digest ?? await sha256Bytes(payload);
          await this.auxStorage.syncPut(
            {
              cacheKey: relPath,
              url: requestedIdentity.imageUrl,
              sourceId: requestedIdentity.sourceId,
              bookId: requestedIdentity.bookId,
              chapterIndex: requestedIdentity.chapterIndex,
              contentHash,
              relativeBlobPath: relPath,
              byteSize: payload.byteLength,
              pinned: chapter !== undefined,
            },
            rootDir,
            (absPath: string): Promise<void> => this.unlinkIfPresent(absPath),
          );
        }
      }
    }); } finally { unpin(); reservation?.release(); }
  }

  async removeResource(
    identity: ReadingImageCacheIdentity,
    isCurrent: () => boolean = this.captureValidity(identity.sourceId, identity.bookId),
  ): Promise<void> {
    assertResourceIdentity(identity);
    const requestedIdentity: ReadingImageCacheIdentity = { ...identity };
    const unpin = this.beginMangaOperation(requestedIdentity);
    try { await this.assertMangaAdmission(requestedIdentity);
      await this.enqueueBookMutation(bookMutationKey(identity.sourceId, identity.bookId), async (): Promise<void> => {
      assertOperationCurrent(isCurrent);
      await this.finishPendingClear(requestedIdentity.sourceId, requestedIdentity.bookId);
      const path = await this.resourcePath(requestedIdentity);
      this.verifiedDigests.remove(path);
      await this.unlinkIfPresent(path);
      await this.unlinkIfPresent(`${path}.sha256`);
      // Do not permit a corrupt migrated resource to be loaded again from v1.
      const legacyDirectory = await this.legacyChapterDirectory(requestedIdentity);
      const manifest = await this.readValidManifest(legacyDirectory, LEGACY_CACHE_FORMAT_VERSION);
      const hash = await legacyResourceHash(requestedIdentity);
      if (manifest !== undefined && sameChapterIdentity(manifest, requestedIdentity) &&
        hasUnambiguousLegacyResourceIdentity(requestedIdentity) && manifest.resourceHashes.indexOf(hash) >= 0) {
        await this.unlinkIfPresent(`${legacyDirectory}/${hash}.bin`);
      }
      if (this.auxStorage.isAttached()) {
        const relPath = toRelativeBlobPath(this.rootDirectory(), path);
        if (relPath !== undefined) {
          await this.auxStorage.syncDeleteKeys([relPath]);
        }
      }
    }); } finally { unpin(); }
  }

  async markChapterComplete(
    chapter: ReadingImageChapterIdentity,
    resources: ReadingImageCacheIdentity[],
    isCurrent: () => boolean = this.captureValidity(chapter.sourceId, chapter.bookId),
  ): Promise<void> {
    assertChapterIdentity(chapter);
    const requestedChapter: ReadingImageChapterIdentity = { ...chapter };
    const requestedResources = resources.map((resource: ReadingImageCacheIdentity): ReadingImageCacheIdentity => ({ ...resource }));
    const mangaChapter = mangaChapterOfIdentity(requestedChapter);
    const identityBytes = mangaChapter === undefined ? undefined : this.mangaIdentityBytes(mangaChapter);
    const reservation = mangaChapter === undefined ? undefined : await this.reserveExternalWrite(mangaChapter,
      (identityBytes?.byteLength ?? 0) * 2 + requestedResources.length * 220 + 1024, chapter.priority);
    const unpin = mangaChapter === undefined ? this.beginMangaOperation(requestedChapter) : (): void => {};
    try { await this.enqueueBookMutation(bookMutationKey(chapter.sourceId, chapter.bookId), async (): Promise<void> => {
      assertOperationCurrent(isCurrent);
      await this.finishPendingClear(requestedChapter.sourceId, requestedChapter.bookId);
      const resourceHashes: string[] = [];
      const manga = requestedResources.some(resource => resource.resourceRef !== undefined);
      if (manga && requestedChapter.mangaDecodeRevision === undefined) throw new Error('MANGA_CACHE_PROFILE_REQUIRED');
      const profile = mangaCacheProfile(requestedChapter.mangaDecodeRevision);
      if (manga && requestedResources.some(resource => resource.resourceRef === undefined)) throw new Error('mixed manga resource manifest');
      const resourceDigests: Record<string, string> = {};
      const directory = await this.chapterDirectory(requestedChapter);
      for (const resource of requestedResources) {
        assertResourceIdentity(resource);
        assertSameChapterIdentity(requestedChapter, resource);
        if (manga && resource.mangaDecodeRevision !== requestedChapter.mangaDecodeRevision) throw new Error('MANGA_CACHE_PROFILE_REQUIRED');
        const hash = await resourceHash(resource);
        if (!(await validResourceFile(`${directory}/${hash}.bin`))) {
          throw new Error('offline reading image manifest cannot reference missing bytes');
        }
        if (manga) {
          const binPath = `${directory}/${hash}.bin`;
          const fingerprint = await readResourceFingerprint(binPath);
          const proof = this.verifiedDigests.get(binPath);
          if (fingerprint !== undefined && proof?.fingerprint === fingerprint) {
            resourceDigests[hash] = proof.digest;
          } else {
            const bytes = await readRawResourceBytes(binPath, isCurrent);
            if (bytes === undefined) throw new Error('offline manga bytes disappeared');
            const digest = await sha256Bytes(bytes);
            if (fingerprint !== undefined) this.verifiedDigests.put(binPath, { fingerprint, digest });
            resourceDigests[hash] = digest;
          }
        }
        if (resourceHashes.indexOf(hash) < 0) resourceHashes.push(hash);
      }
      resourceHashes.sort();
      const manifest: ReadingImageChapterManifest = {
        formatVersion: CACHE_FORMAT_VERSION,
        sourceId: requestedChapter.sourceId,
        bookId: requestedChapter.bookId,
        chapterIndex: requestedChapter.chapterIndex,
        contentVersion: requestedChapter.contentVersion,
        resourceHashes,
        completedAt: Date.now(),
      };
      if (requestedChapter.chapterId !== undefined && manga) manifest.chapterId = requestedChapter.chapterId;
      if (manga) { manifest.manga = true; manifest.resourceDigests = resourceDigests; }
      if (profile !== undefined) manifest.mangaCacheProfile = profile;
      await ensureDirectory(directory);
      if (identityBytes !== undefined) await this.writeAtomicBytes(`${directory}/manga-identity.json`, identityBytes, isCurrent, mangaChapter);
      const manifestBytes = new util.TextEncoder().encodeInto(JSON.stringify(manifest));
      await this.assertWriteCapacity(directory, manifestBytes.byteLength, mangaChapter !== undefined);
      await this.writeAtomicBytes(manifestPathForDirectory(directory, profile), manifestBytes, isCurrent, mangaChapter);
      // Publication never reclaims another version (or an active display's
      // resources). Only an explicit Core-first book clear owns that decision.
    }); } finally { unpin(); reservation?.release(); }
  }

  async isChapterComplete(chapter: ReadingImageChapterIdentity): Promise<boolean> {
    assertChapterIdentity(chapter);
    const requestedChapter: ReadingImageChapterIdentity = { ...chapter };
    const isCurrent = this.captureValidity(chapter.sourceId, chapter.bookId);
    let complete = false;
    const unpin = this.beginMangaOperation(requestedChapter);
    try { await this.assertMangaAdmission(requestedChapter);
      await this.enqueueBookMutation(bookMutationKey(chapter.sourceId, chapter.bookId), async (): Promise<void> => {
      assertOperationCurrent(isCurrent);
      await this.finishPendingClear(requestedChapter.sourceId, requestedChapter.bookId);
      let value = await this.readValidManifest(await this.chapterDirectory(requestedChapter), CACHE_FORMAT_VERSION,
        mangaCacheProfile(requestedChapter.mangaDecodeRevision), isCurrent, requestedChapter.mangaDecodeRevision !== undefined);
      if (value === undefined && mangaChapterOfIdentity(requestedChapter) !== undefined) value = await this.readValidManifest(
        await this.ordinalChapterDirectory(requestedChapter), CACHE_FORMAT_VERSION, mangaCacheProfile(requestedChapter.mangaDecodeRevision), isCurrent, true);
      assertOperationCurrent(isCurrent);
      complete = value !== undefined && sameChapterIdentity(value, requestedChapter) &&
        (value.manga !== true || requestedChapter.mangaDecodeRevision !== undefined);
    }); } finally { unpin(); }
    return complete;
  }

  /** An ordinal without a body version cannot prove the current catalog's assets. */
  async isChapterMaterialized(sourceId: string, bookId: string, chapterIndex: number): Promise<boolean> {
    assertNonBlankValue(sourceId, 'sourceId');
    assertNonBlankValue(bookId, 'bookId');
    if (!Number.isSafeInteger(chapterIndex) || chapterIndex < 0) {
      throw new Error('chapterIndex must be a non-negative safe integer');
    }
    // Core must supply its stable chapter/body scope before this projection
    // can report completeness. Exact version checks remain available above.
    return false;
  }

  private async readValidManifest(directory: string, formatVersion: number, profile?: string,
    isCurrent: () => boolean = (): boolean => !this.storageState.closed, manga: boolean = false): Promise<ReadingImageChapterManifest | undefined> {
    try {
      const value = await readDiskManifestIdentity(directory, formatVersion, isCurrent, profile, manga);
      if (value === undefined || !Array.isArray(value.resourceHashes) ||
        (!manga && profile === undefined && !isTextOwnershipManifest(value))) return undefined;
      for (const hash of value.resourceHashes) {
        if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash) ||
          !(await validResourceFile(`${directory}/${hash}.bin`))) return undefined;
        if (value.manga === true) {
          const expected = value.resourceDigests?.[hash];
          if (expected === undefined || !/^[0-9a-f]{64}$/.test(expected) ||
            !(await this.matchesResourceDigest(`${directory}/${hash}.bin`, expected, isCurrent))) return undefined;
        }
      }
      return value;
    } catch (_) {
      return undefined;
    }
  }

  private async matchesResourceDigest(path: string, expected: string,
    isCurrent: () => boolean = (): boolean => !this.storageState.closed): Promise<boolean> {
    assertOperationCurrent(isCurrent);
    const proofEpoch = this.digestProofEpoch;
    const before = await readResourceFingerprint(path);
    const verified = this.verifiedDigests.get(path);
    if (before !== undefined && verified?.fingerprint === before && verified.digest === expected) {
      assertOperationCurrent(isCurrent); return true;
    }
    return (await this.readVerifiedResourceBytes(path, expected, before, proofEpoch, isCurrent)) !== undefined;
  }

  private async readVerifiedResourceBytes(path: string, expected: string, before: string | undefined, proofEpoch: number,
    isCurrent: () => boolean): Promise<Uint8Array | undefined> {
    const proof = this.verifiedDigests.get(path);
    const alreadyVerified = before !== undefined && proof?.fingerprint === before && proof.digest === expected;
    if (!alreadyVerified) this.verifiedDigests.remove(path);
    const bytes = await readRawResourceBytes(path, isCurrent);
    if (bytes === undefined || (!alreadyVerified && await sha256Bytes(bytes) !== expected)) return undefined;
    const after = await readResourceFingerprint(path);
    assertOperationCurrent(isCurrent);
    if (before !== undefined && after !== before) return undefined;
    if (after !== undefined && before === after && proofEpoch === this.digestProofEpoch)
      this.verifiedDigests.put(path, { fingerprint: after, digest: expected });
    return bytes;
  }

  /** Called only after Core has invalidated the corresponding usable refs. */
  async clearBook(sourceId: string, bookId: string, manga: boolean = false): Promise<void> {
    assertNonBlankValue(sourceId, 'sourceId');
    assertNonBlankValue(bookId, 'bookId');
    const key = bookMutationKey(sourceId, bookId);
    if (manga) {
      this.mangaBooks.add(key);
      // Ordinary clear never turns a Core candidate into blanket book deletion.
      await this.maintainMangaStorage('clear', { sourceId, bookId });
      return;
    }
    this.bookClearGenerations.set(key, (this.bookClearGenerations.get(key) ?? 0) + 1);
    await this.enqueueBookMutation(key, async (): Promise<void> => {
      const directory = `${this.rootDirectory()}/${await bookHash(sourceId, bookId)}`;
      for (const proofPath of this.verifiedDigests.keys()) if (proofPath.startsWith(`${directory}/`)) this.verifiedDigests.remove(proofPath);
      const marker = await this.clearMarkerPath(sourceId, bookId);
      await ensureDirectory(`${this.rootDirectory()}/.clear`);
      // Keep this small durable intent until deletion finishes. After a crash,
      // reads/writes resume the already-authorized deletion before admission.
      await this.writeAtomicBytes(marker, new util.TextEncoder().encodeInto('clear'));
      await this.finishPendingClear(sourceId, bookId);
    });
    // Record/recover the exact text clear before inspecting historical manga
    // owners: an ownership I/O failure must retain the durable pending intent.
    if (await this.isMangaBook(sourceId, bookId)) await this.maintainMangaStorage('clear', { sourceId, bookId });
  }

  /** Core and the download coordinator revoke the exact text consumer first.
   * A durable chapter intent shares the existing book mutation serialization. */
  async clearChapter(sourceId: string, bookId: string, chapterIndex: number, captured?: ReadingImageCleanupFile[],
    current?: () => boolean): Promise<void> {
    assertNonBlankValue(sourceId, 'sourceId'); assertNonBlankValue(bookId, 'bookId');
    if (!Number.isSafeInteger(chapterIndex) || chapterIndex < 0) throw new Error('invalid chapterIndex');
    const key = bookMutationKey(sourceId, bookId);
    this.bookClearGenerations.set(key, (this.bookClearGenerations.get(key) ?? 0) + 1);
    await this.enqueueBookMutation(key, async (): Promise<void> => {
      if (captured !== undefined) {
        await this.clearCapturedTextFiles(sourceId, bookId, chapterIndex, captured, current);
        return;
      }
      await ensureDirectory(`${this.rootDirectory()}/.clear`);
      const marker = `${await this.clearMarkerPath(sourceId, bookId)}.chapter-${chapterIndex}`;
      await this.writeAtomicBytes(marker, new util.TextEncoder().encodeInto('clear'));
      await this.finishPendingChapterClears(sourceId, bookId);
    });
  }

  private clearOpsContext(onUnlinkedBlob?: (absPath: string) => void): ReadingImageClearOpsContext {
    return {
      rootDirectory: (): string => this.rootDirectory(),
      legacyRootDirectory: (): string => this.legacyRootDirectory(),
      isOpen: (): boolean => !this.storageState.closed,
      mangaPhysicalKey: (stat: fileIo.Stat): string => this.mangaPhysicalKey(stat),
      removeVerifiedDigest: (path: string): void => { this.verifiedDigests.remove(path); },
      verifiedDigestKeys: (): string[] => this.verifiedDigests.keys(),
      writeAtomicBytes: (path: string, bytes: Uint8Array, isCurrent?: () => boolean): Promise<void> =>
        this.writeAtomicBytes(path, bytes, isCurrent),
      unlinkIfPresent: (path: string): Promise<void> => this.unlinkIfPresent(path),
      onUnlinkedBlob,
    };
  }

  private async clearCapturedTextFiles(sourceId: string, bookId: string, chapterIndex: number,
    captured: ReadingImageCleanupFile[], current?: () => boolean): Promise<void> {
    const deletedRelPaths: string[] = [];
    const rootDir = this.rootDirectory();
    try {
      await clearCapturedTextFilesOps(this.clearOpsContext((absPath: string): void => {
        const relPath = toRelativeBlobPath(rootDir, absPath);
        if (relPath !== undefined) deletedRelPaths.push(relPath);
      }), sourceId, bookId, chapterIndex, captured, current);
    } finally {
      if (deletedRelPaths.length > 0 && this.auxStorage.isAttached()) {
        await this.auxStorage.syncDeleteKeys(deletedRelPaths);
      }
    }
  }

  private async finishPendingChapterClears(sourceId: string, bookId: string): Promise<void> {
    const deletedRelPaths: string[] = [];
    const rootDir = this.rootDirectory();
    try {
      await finishPendingChapterClearsOps(this.clearOpsContext((absPath: string): void => {
        const relPath = toRelativeBlobPath(rootDir, absPath);
        if (relPath !== undefined) deletedRelPaths.push(relPath);
      }), sourceId, bookId);
    } finally {
      if (deletedRelPaths.length > 0 && this.auxStorage.isAttached()) {
        await this.auxStorage.syncDeleteKeys(deletedRelPaths);
      }
    }
  }

  private async finishPendingClear(sourceId: string, bookId: string): Promise<void> {
    const deletedRelPaths: string[] = [];
    const rootDir = this.rootDirectory();
    try {
      await finishPendingClearOps(this.clearOpsContext((absPath: string): void => {
        const relPath = toRelativeBlobPath(rootDir, absPath);
        if (relPath !== undefined) deletedRelPaths.push(relPath);
      }), sourceId, bookId);
    } finally {
      if (deletedRelPaths.length > 0 && this.auxStorage.isAttached()) {
        await this.auxStorage.syncDeleteKeys(deletedRelPaths);
      }
    }
  }

  private async ownsTextResource(identity: ReadingImageCacheIdentity): Promise<boolean> {
    const directory = await this.chapterDirectory(identity);
    const hash = await resourceHash(identity);
    for (const fileName of ['manifest.json', 'text-identity.json']) {
      const value = await readTextManifestIdentity(directory, CACHE_FORMAT_VERSION, (): boolean => !this.storageState.closed, fileName, true);
      if (value !== undefined && isTextOwnershipManifest(value) && sameChapterIdentity(value, identity) &&
        (fileName !== 'text-identity.json' || value.cacheOwner === TEXT_CACHE_OWNER) && value.resourceHashes.indexOf(hash) >= 0) return true;
    }
    return false;
  }

  /** Partial writes need durable ownership without publishing completion. */
  private async recordTextResourceOwnership(identity: ReadingImageCacheIdentity, current: () => boolean): Promise<void> {
    const directory = await this.chapterDirectory(identity);
    if (await containsMangaManifest(directory, (): boolean => !this.storageState.closed)) throw new Error('text image cache cannot overwrite manga ownership');
    const previous = await readTextManifestIdentity(directory, CACHE_FORMAT_VERSION, (): boolean => !this.storageState.closed, 'text-identity.json', true);
    if ((previous === undefined && await fileIo.access(`${directory}/text-identity.json`)) ||
      (previous !== undefined && (!isTextOwnershipManifest(previous) || previous.cacheOwner !== TEXT_CACHE_OWNER ||
      !sameChapterIdentity(previous, identity)))) throw new Error('text image cache ownership mismatch');
    const hashes = new Set<string>(previous?.resourceHashes ?? []);
    hashes.add(await resourceHash(identity));
    const ownership: ReadingImageChapterManifest = { formatVersion: CACHE_FORMAT_VERSION, cacheOwner: TEXT_CACHE_OWNER,
      sourceId: identity.sourceId, bookId: identity.bookId, chapterIndex: identity.chapterIndex,
      contentVersion: identity.contentVersion, resourceHashes: Array.from(hashes).sort(), completedAt: 0 };
    await this.writeAtomicBytes(`${directory}/text-identity.json`, new util.TextEncoder().encodeInto(JSON.stringify(ownership)), current);
  }

  private async clearMarkerPath(sourceId: string, bookId: string): Promise<string> {
    return `${this.rootDirectory()}/.clear/${await bookHash(sourceId, bookId)}.pending`;
  }

  private async chapterDirectory(identity: ReadingImageChapterIdentity): Promise<string> {
    const chapter = mangaChapterOfIdentity(identity);
    if (chapter !== undefined) return `${this.rootDirectory()}/${await bookHash(identity.sourceId, identity.bookId)}/` +
      `.manga/${await sha256Text(chapter.chapterId)}/${await sha256Text(chapter.contentVersion)}`;
    return this.ordinalChapterDirectory(identity);
  }

  private async ordinalChapterDirectory(identity: ReadingImageChapterIdentity): Promise<string> {
    return `${this.rootDirectory()}/${await bookHash(identity.sourceId, identity.bookId)}/` +
      `${identity.chapterIndex}/${await sha256Text(identity.contentVersion)}`;
  }

  private async isMangaBook(sourceId: string, bookId: string): Promise<boolean> {
    const key = bookMutationKey(sourceId, bookId);
    if (this.mangaBooks.has(key)) return true;
    const directory = `${this.rootDirectory()}/${await bookHash(sourceId, bookId)}`;
    if (await fileIo.access(`${directory}/.manga`) || await containsMangaManifest(directory, (): boolean => !this.storageState.closed) ||
      await containsMangaManifest(`${this.legacyRootDirectory()}/${await legacyBookHash(sourceId, bookId)}`, (): boolean => !this.storageState.closed)) {
      this.mangaBooks.add(key); return true;
    }
    return false;
  }


  private async legacyChapterDirectory(identity: ReadingImageChapterIdentity): Promise<string> {
    return `${this.legacyRootDirectory()}/${await legacyBookHash(identity.sourceId, identity.bookId)}/${identity.chapterIndex}`;
  }

  private async resourcePath(identity: ReadingImageCacheIdentity): Promise<string> {
    return `${await this.chapterDirectory(identity)}/${await resourceHash(identity)}.bin`;
  }

  private enqueueBookMutation(
    key: string,
    operation: () => Promise<void>,
  ): Promise<void> {
    this.storageState.inFlightWriteRevision += 1;
    const previous = this.bookMutationTails.get(key) ?? Promise.resolve();
    const task = previous.catch((): void => {}).then(operation);
    const settled = task.catch((): void => {});
    this.bookMutationTails.set(key, settled);
    return task.finally((): void => {
      this.storageState.inFlightWriteRevision += 1;
      if (this.bookMutationTails.get(key) === settled) {
        this.bookMutationTails.delete(key);
      }
    });
  }

  private rootDirectory(): string {
    return `${readerHostFilesDirectory(this.context.filesDir)}/reader-offline/images-v2`;
  }

  private legacyRootDirectory(): string {
    return `${readerHostFilesDirectory(this.context.filesDir)}/reader-offline/images-v1`;
  }

  private async writeAtomicBytes(path: string, bytes: Uint8Array, isCurrent?: () => boolean,
    owner?: MangaStorageChapter): Promise<void> {
    this.verifiedDigests.remove(path);
    const inventoried = path.startsWith(`${this.rootDirectory()}/`) || path.startsWith(`${this.legacyRootDirectory()}/`);
    const relPath = toRelativeBlobPath(this.rootDirectory(), path);
    const performWrite = async (): Promise<void> => {
      await this.blobStore.writeAtomicBytes(path, bytes, isCurrent, {
        onBegin: (): void => {
          this.storageState.inFlightWriteRevision += 1;
        },
        onEnd: (): void => {
          this.storageState.inFlightWriteRevision += 1;
        },
        onError: (): void => {
          if (inventoried) this.invalidateMangaBudgetInventory();
        },
        onCommit: async (): Promise<void> => {
          if (relPath !== undefined) {
            this.auxStorage.retirePendingUnlink(relPath);
          }
          if (owner !== undefined) await recordMangaBudgetPathOps(this.evictionOpsContext(), path, [owner], false);
          else if (inventoried) this.invalidateMangaBudgetInventory();
        },
      });
    };
    if (relPath !== undefined) {
      await this.auxStorage.runWithPathGuard(relPath, performWrite);
      return;
    }
    await performWrite();
  }

  private async assertWriteCapacity(directory: string, writeBytes: number, manga: boolean = false): Promise<void> {
    if (!manga) {
      const freeBytes = await this.freeSpaceProbe.getFreeBytes(directory);
      try {
        assertReadingOfflineWriteCapacity(freeBytes, writeBytes, MIN_READING_IMAGE_FREE_RESERVE_BYTES);
      } catch (error) {
        if (error instanceof ReadingOfflineMaterializationError &&
          (error as unknown as { code?: string }).code === 'storage_full') {
          throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
        }
        throw error;
      }
      return;
    }
    const capacity = await this.mangaStorageCapacityForPath(directory);
    try {
      assertReadingOfflineWriteCapacity(
        capacity.freeBytes,
        Math.max(writeBytes, this.storageState.mangaReservedBytes),
        capacity.systemReserveBytes,
      );
    } catch (error) {
      if (error instanceof ReadingOfflineMaterializationError &&
        (error as unknown as { code?: string }).code === 'storage_full') {
        throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
      }
      throw error;
    }
  }

  private async unlinkIfPresent(path: string): Promise<void> {
    this.verifiedMangaIdentityPaths.delete(path);
    try {
      if (await this.blobStore.unlinkFile(path)) {
        this.storageState.inFlightWriteRevision += 1;
      }
    } catch (error) {
      this.invalidateMangaBudgetInventory();
      throw error;
    }
    mangaBudgetFileRemovedOps(this.evictionOpsContext(), path);
  }

}
