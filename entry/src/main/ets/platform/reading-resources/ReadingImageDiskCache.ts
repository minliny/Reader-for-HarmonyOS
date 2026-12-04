import { readerHostFilesDirectory } from '../../common/diagnostics/ReaderPublicFixtureScope';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import {
  assertReadingOfflineWriteCapacity,
  ReadingOfflineMaterializationError,
} from '../contracts/ReadingOfflineContract';
import {
  CACHE_FORMAT_VERSION,
  HarmonyReadingImageFreeSpaceProbe,
  LEGACY_CACHE_FORMAT_VERSION,
  MANGA_BUDGET_CALIBRATION_MS,
  MANGA_CACHE_BUDGET_MAX_BYTES,
  MANGA_FOREGROUND_CHECK_MS,
  MANGA_FOREGROUND_RESERVE_BYTES,
  MANGA_IDENTITY_METADATA_BYTES,
  MANGA_READ_TTL_SECONDS,
  MAX_READING_IMAGE_BYTES,
  MIN_READING_IMAGE_FREE_RESERVE_BYTES,
  TEXT_CACHE_OWNER,
  type MangaBudgetInventory,
  type MangaExpiryGuard,
  type MangaExternalFile,
  type MangaExternalStorage,
  type MangaInventoryFile,
  type MangaStorageAuthority,
  type MangaStorageBuckets,
  type MangaStorageCapacity,
  type MangaStorageChapter,
  type MangaStorageClass,
  type MangaStorageCleanup,
  type MangaStorageGrant,
  type MangaStoragePolicy,
  type MangaStorageReason,
  type MangaStorageScope,
  type MangaWriteReservation,
  type ReadingImageCacheIdentity,
  type ReadingImageChapterIdentity,
  type ReadingImageChapterManifest,
  type ReadingImageCleanupFile,
  type ReadingImageCleanupInventory,
  type ReadingImageDigestProof,
  type ReadingImageFreeSpaceProbe,
  type ReadingImageStorageSnapshot,
  type ReadingImageStorageSummary,
  type ReadingInventoryFile,
  type ReadingTextStorageChapter,
  type ReadingTextStorageImageChapter,
  type ReadingTextStoragePolicy,
  type SharedDownloadStoragePolicy,
} from './ReadingImageDiskCacheTypes';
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
  copyChapterIdentity,
  copyResourceIdentity,
  ensureDirectory,
  fetchAuthorityClassBatch,
  fetchAuthorityClassSnapshot,
  fetchAuthorityPolicyBatch,
  hasUnambiguousLegacyResourceIdentity,
  isNotFoundError,
  isTextOwnershipManifest,
  legacyBookHash,
  legacyMangaResourceHash,
  legacyResourceHash,
  listFileIfPresent,
  mangaCacheProfile,
  mangaChapterKey,
  mangaChapterOfIdentity,
  mangaDerivedDeletionFilesForChapter,
  manifestPathForDirectory,
  performAtomicFileWrite,
  readDiskManifestIdentity,
  readDiskManifestIdentityAnyVersion,
  readMangaMetadataBytes,
  readRawResourceBytes,
  readResourceFingerprint,
  readTextManifestIdentity,
  readTextManifestIdentityAnyVersion,
  removeEmptyDirectory,
  resourceHash,
  sameChapterIdentity,
  sha256Bytes,
  sha256Text,
  statIfPresent,
  validResourceFile,
} from './ReadingImageCacheFiles';

function textStorageKey(chapter: ReadingTextStorageChapter): string {
  return JSON.stringify([chapter.sourceId, chapter.bookId, chapter.chapterIndex]);
}

interface MangaBudgetReading {
  buckets: MangaStorageBuckets;
  capacity: MangaStorageCapacity;
  revision: number;
}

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
  // Reuse the platform LRU; this contains no pixels or credentials.
  private readonly verifiedDigests: util.LRUCache<string, ReadingImageDigestProof> = new util.LRUCache<string, ReadingImageDigestProof>(16384);
  private digestProofEpoch: number = 0;
  private readonly inFlightWrites = new Map<string, Promise<void>>();
  /**
   * Serializes destructive/constructive mutations for one book identity.
   * A chapter clear or corrupt-resource removal must not race a background
   * prefetch and recreate bytes after the caller has declared them gone.
   * Different books remain independent and still use the two write lanes.
   */
  private readonly bookMutationTails = new Map<string, Promise<void>>();
  private readonly bookClearGenerations = new Map<string, number>();
  private readonly writeLaneA: AsyncSerialLane = new AsyncSerialLane();
  private readonly writeLaneB: AsyncSerialLane = new AsyncSerialLane();
  private nextWriteLane: number = 0;
  private nextTemporaryFile: number = 0;
  private mangaAuthority: MangaStorageAuthority | undefined;
  private mangaAuthorityReady: Promise<void> | undefined;
  private mangaExternal: MangaExternalStorage | undefined;
  private readonly mangaPolicyLane: AsyncSerialLane = new AsyncSerialLane();
  private readonly mangaBusy = new Map<string, number>();
  private readonly mangaEvicting = new Map<string, MangaStorageGrant>();
  private readonly mangaClaiming = new Set<string>();
  private readonly mangaBooks = new Set<string>();
  private readonly verifiedMangaIdentityPaths = new Set<string>();
  private closed: boolean = false;
  private configuredCacheLimitBytes: number | undefined;
  private configuredCleanupTtlSeconds: number | undefined;
  private storagePolicyReady: Promise<void> | undefined;
  private mangaExpiryTask: Promise<void> | undefined;
  private mangaExpiryTaskTtlSeconds: number | undefined;
  private mangaExpiryTaskScope: string = '';
  private mangaLastForegroundCheck: number = 0;
  private mangaStorageEpoch: number = 0;
  private mangaBudgetInventory: MangaBudgetInventory | undefined;
  private mangaInventoryRevision: number = 0;
  private mangaRestoreRequests: number = 0;
  private mangaRestoreBlocked: boolean = false;
  private mangaReservedBytes: number = 0;
  private mangaOrdinaryReservedBytes: number = 0;
  private mangaOriginalReservedBytes: number = 0;
  private mangaDerivedReservedBytes: number = 0;
  private inFlightWriteRevision: number = 0;

  constructor(
    context: common.UIAbilityContext,
    freeSpaceProbe: ReadingImageFreeSpaceProbe = new HarmonyReadingImageFreeSpaceProbe(),
  ) {
    this.context = context;
    this.freeSpaceProbe = freeSpaceProbe;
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
      this.mangaAuthorityReady = this.mangaPolicyLane.enqueue(async (): Promise<void> => {
        const pending = await authority.pending();
        if (this.mangaAuthority !== authority || this.closed) return;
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
    this.mangaRestoreRequests += 1;
    this.mangaStorageEpoch += 1;
    this.invalidateMangaBudgetInventory();
    try {
      return await this.mangaPolicyLane.enqueue(async (): Promise<T> => {
        await Promise.all(Array.from(this.bookMutationTails.values()).map(task => task.catch((): void => {})));
        let restored = false;
        try {
          const value = await restore();
          restored = true;
          return value;
        } finally {
          this.mangaRestoreBlocked = true;
          try {
            await this.reconcileMangaRestore();
          } catch (error) {
            // Keep admission blocked until maintenance reconciles Core's
            // pending set. Preserve an earlier restore error for its owner.
            if (restored) throw error;
          }
        }
      });
    } finally { this.mangaRestoreRequests -= 1; }
  }

  private async reconcileMangaRestore(): Promise<void> {
    const pending = await this.mangaAuthority?.pending() ?? [];
    this.mangaEvicting.clear();
    for (const grant of pending) this.mangaEvicting.set(mangaChapterKey(grant), grant);
    this.mangaClaiming.clear();
    this.mangaRestoreBlocked = false;
  }

  /** Keep the current and two recent chapters pinned for the reading session. */
  pinMangaChapter(chapter: MangaStorageChapter): () => void {
    assertMangaStorageChapter(chapter);
    const key = mangaChapterKey(chapter);
    if (this.mangaRestoreRequests > 0 || this.mangaRestoreBlocked) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
    if (this.closed || this.mangaEvicting.has(key) || this.mangaClaiming.has(key)) throw new Error('MANGA_CACHE_EVICTING');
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

  async reserveExternalWrite(
    chapter: MangaStorageChapter,
    bytes: number,
    priority: 'foreground' | 'background' = 'foreground',
    kind: 'original' | 'derived' = 'original',
  ): Promise<MangaWriteReservation> {
    assertMangaStorageChapter(chapter);
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('invalid manga write reservation');
    const unpin = this.pinMangaChapter(chapter);
    let ordinaryReservation = false;
    try {
      await this.loadMangaStorageAuthority();
      await this.mangaPolicyLane.enqueue(async (): Promise<void> => {
        if (this.mangaRestoreRequests > 0 || this.mangaRestoreBlocked) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
        if (this.mangaEvicting.has(mangaChapterKey(chapter))) throw new Error('MANGA_CACHE_EVICTING');
        ordinaryReservation = kind === 'derived' ||
          (await this.mangaAuthority?.classify(chapter) ?? 'unknown') !== 'download';
        const needed = bytes + (priority === 'background' ? MANGA_FOREGROUND_RESERVE_BYTES : 0);
        const fits = (budget: MangaBudgetReading): boolean => {
          const { buckets, capacity } = budget;
          const bucketFits = kind === 'derived' ?
            buckets.derivedBytes + this.mangaDerivedReservedBytes + needed <= capacity.derivedBudgetBytes :
            buckets.originalBytes + this.mangaOriginalReservedBytes + needed <= capacity.originalBudgetBytes;
          return capacity.freeBytes >= capacity.systemReserveBytes + this.mangaReservedBytes + needed &&
            (!ordinaryReservation || (bucketFits &&
              buckets.ordinaryBytes + this.mangaOrdinaryReservedBytes + needed <= capacity.cacheBudgetBytes));
        };
        let admitted = false;
        for (let retry = 0; retry < 3; retry++) {
          let snapshot = await this.readMangaBudget();
          if (!fits(snapshot)) {
            await this.evictMangaCandidates('capacity', undefined, async (): Promise<boolean> => fits(await this.readMangaBudget()));
            snapshot = await this.readMangaBudget();
          }
          if (snapshot.revision === this.mangaInventoryRevision) {
            admitted = fits(snapshot);
            break;
          }
          if (retry === 2) throw new Error('MANGA_CACHE_INVENTORY_CHANGED');
        }
        if (!admitted) throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
        if (this.closed || this.mangaEvicting.has(mangaChapterKey(chapter))) throw new Error('MANGA_CACHE_EVICTING');
        this.mangaReservedBytes += bytes;
        if (ordinaryReservation) {
          this.mangaOrdinaryReservedBytes += bytes;
          if (kind === 'derived') this.mangaDerivedReservedBytes += bytes;
          else this.mangaOriginalReservedBytes += bytes;
        }
      });
    } catch (error) { unpin(); throw error; }
    let released = false;
    return { release: (): void => {
      if (released) return;
      released = true;
      this.mangaReservedBytes -= bytes;
      if (ordinaryReservation) {
        this.mangaOrdinaryReservedBytes -= bytes;
        if (kind === 'derived') this.mangaDerivedReservedBytes -= bytes;
        else this.mangaOriginalReservedBytes -= bytes;
      }
      unpin();
    } };
  }

  async maintainMangaStorage(
    reason: MangaStorageReason = 'expiry',
    scope?: MangaStorageScope,
  ): Promise<void> {
    if (reason === 'expiry') { await this.maintainMangaExpiry(scope); return; }
    await this.mangaPolicyLane.enqueue(async (): Promise<void> => {
      if (this.mangaRestoreRequests > 0) return;
      if (this.mangaRestoreBlocked) await this.reconcileMangaRestore();
      await this.evictMangaCandidates(reason, scope);
    });
  }

  async readPolicy(): Promise<SharedDownloadStoragePolicy> {
    const capacity = await this.mangaStorageCapacity();
    return {
      capacityBytes: capacity.cacheBudgetBytes,
      expiryDays: (this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS) / 86400,
    };
  }

  async configurePolicy(policy: SharedDownloadStoragePolicy): Promise<SharedDownloadStoragePolicy> {
    if (!Number.isSafeInteger(policy.expiryDays) || policy.expiryDays < 1 || policy.expiryDays > 365 ||
      !Number.isSafeInteger(policy.capacityBytes) || policy.capacityBytes < 0) {
      throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
    }
    const capacity = await this.mangaStorageCapacity();
    if (policy.capacityBytes === capacity.cacheBudgetBytes) {
      await this.persistStoragePolicy(this.configuredCacheLimitBytes === undefined ? undefined :
        this.configuredCacheLimitBytes / (1024 * 1024), policy.expiryDays);
    } else {
      const maximum = capacity.totalBytes === undefined ? MANGA_CACHE_BUDGET_MAX_BYTES :
        Math.min(MANGA_CACHE_BUDGET_MAX_BYTES, Math.max(0, capacity.totalBytes - capacity.systemReserveBytes));
      if (policy.capacityBytes < 128 * 1024 * 1024 || policy.capacityBytes > maximum ||
        policy.capacityBytes > MANGA_CACHE_BUDGET_MAX_BYTES || policy.capacityBytes % (1024 * 1024) !== 0) {
        throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
      }
      await this.configureStoragePolicy(policy.capacityBytes / (1024 * 1024), policy.expiryDays);
    }
    return this.readPolicy();
  }

  async captureReadingStorageInventory(): Promise<ReadingImageStorageSnapshot> {
    await this.loadMangaStorageAuthority();
    const writeRevision = this.inFlightWriteRevision;
    const files = await this.readingInventory();
    const physical = new Map<string, ReadingInventoryFile[]>();
    for (const file of files) {
      const aliases = physical.get(file.physicalKey) ?? [];
      aliases.push(file); physical.set(file.physicalKey, aliases);
    }
    const chapters = new Map<string, ReadingTextStorageImageChapter>();
    const protectedChapters = new Map<string, ReadingTextStorageChapter>();
    let scanChanged = false;
    for (const aliases of physical.values()) {
      const text = aliases.filter(file => file.textOwner !== undefined);
      const owner = text[0]?.textOwner;
      if (owner === undefined) continue;
      const key = textStorageKey(owner);
      const measured: ReadingTextStorageImageChapter = chapters.get(key) ?? {
        sourceId: owner.sourceId, bookId: owner.bookId, chapterIndex: owner.chapterIndex, contentBytes: 0,
      };
      measured.contentBytes += Math.max(...aliases.map(file => file.size));
      for (const file of aliases) {
        if (file.textOwner === undefined || file.live || this.inFlightWrites.has(file.path) ||
          this.bookMutationTails.has(bookMutationKey(owner.sourceId, owner.bookId)) ||
          textStorageKey(file.textOwner) !== key) protectedChapters.set(key, owner);
        const stat = await statIfPresent(file.path);
        if (stat === undefined || this.mangaPhysicalKey(stat) !== file.physicalKey || String(stat.mtimeNs) !== file.mtime) {
          scanChanged = true;
          protectedChapters.set(key, owner);
          continue;
        }
        const seconds = Math.floor(Number(stat.mtimeNs) / 1000000000);
        if (Number.isSafeInteger(seconds) && seconds >= 0) {
          measured.cachedAtSeconds = Math.max(measured.cachedAtSeconds ?? 0, seconds);
        }
      }
      if (protectedChapters.has(key)) {
        for (const file of text) {
          const known = file.textOwner!;
          protectedChapters.set(textStorageKey(known), known);
        }
      }
      chapters.set(key, measured);
    }
    return {
      files, writeRevision: scanChanged ? -1 : writeRevision,
      hostImageChapters: Array.from(chapters.values()), protectedChapters: Array.from(protectedChapters.values()),
    };
  }

  isReadingStorageInventoryCurrent(snapshot: ReadingImageStorageSnapshot): boolean {
    return !this.closed && snapshot.writeRevision === this.inFlightWriteRevision;
  }

  async readingStorageSummary(
    snapshot: ReadingImageStorageSnapshot,
    textPolicy: (chapter: ReadingTextStorageChapter) => ReadingTextStoragePolicy | undefined): Promise<ReadingImageStorageSummary> {
    const physical = new Map<string, ReadingInventoryFile[]>();
    const owners = new Map<string, MangaStorageChapter>();
    for (const file of snapshot.files) {
      const aliases = physical.get(file.physicalKey) ?? [];
      aliases.push(file); physical.set(file.physicalKey, aliases);
      for (const owner of file.owners) owners.set(mangaChapterKey(owner), owner);
    }
    const classes = await fetchAuthorityClassSnapshot(this.mangaAuthority, Array.from(owners.values()));
    const mangaEligible = await this.mangaCleanablePhysicalKeys(snapshot.files);
    const protectedText = new Set(snapshot.protectedChapters.map(chapter => textStorageKey(chapter)));
    let totalBytes = 0, retainedBytes = 0, automaticBytes = 0, cleanableBytes = 0, classificationKnown = true;
    for (const [physicalKey, aliases] of physical) {
      const size = Math.max(...aliases.map(file => file.size));
      let retained = false, known = true, removable = true;
      const hasText = aliases.some(file => file.textOwner !== undefined);
      for (const file of aliases) {
        if (file.live || this.inFlightWrites.has(file.path)) removable = false;
        if (file.textOwner !== undefined) {
          const policy = textPolicy(file.textOwner);
          if (policy === undefined) { known = false; removable = false; }
          else { retained = retained || policy.retained; removable = removable && !policy.retained && !policy.inUse; }
          if (protectedText.has(textStorageKey(file.textOwner))) removable = false;
          if (this.bookMutationTails.has(bookMutationKey(file.textOwner.sourceId, file.textOwner.bookId))) removable = false;
        } else if (file.owners.length > 0) {
          for (const owner of file.owners) {
            const classification = classes.get(mangaChapterKey(owner)) ?? 'unknown';
            if (classification === 'unknown' || classification === 'missing') known = false;
            retained = retained || (!file.external && classification === 'download');
          }
          if (hasText || !mangaEligible.has(physicalKey)) removable = false;
        } else {
          if (!file.path.endsWith('/storage-policy.json') && !file.path.startsWith(`${this.rootDirectory()}/.clear/`)) known = false;
          removable = false;
        }
      }
      totalBytes += size;
      if (retained) retainedBytes += size;
      else {
        automaticBytes += size;
        if (known && removable) cleanableBytes += size;
      }
      classificationKnown = classificationKnown && known;
    }
    const capacity = await this.mangaStorageCapacity();
    return {
      totalBytes, retainedBytes, automaticBytes,
      cleanableBytes: !this.closed && snapshot.writeRevision === this.inFlightWriteRevision ? cleanableBytes : undefined,
      availableBytes: capacity.freeBytes, classificationKnown,
    };
  }

  async readingStorageBookIndex(snapshot: ReadingImageStorageSnapshot): Promise<Map<string, number | undefined>> {
    const byBook = new Map<string, Map<string, number>>();
    for (const file of snapshot.files) {
      const owners: { sourceId: string; bookId: string; }[] = file.textOwner === undefined ? file.owners : [file.textOwner];
      for (const owner of owners) {
        const key = JSON.stringify([owner.sourceId, owner.bookId]);
        const physical = byBook.get(key) ?? new Map<string, number>();
        physical.set(file.physicalKey, Math.max(file.size, physical.get(file.physicalKey) ?? 0));
        byBook.set(key, physical);
      }
    }
    const unknown = new Set<string>();
    for (const file of snapshot.files) {
      if (file.textOwner === undefined && file.owners.length === 0) {
        for (const root of [this.rootDirectory(), this.legacyRootDirectory()]) {
          if (!file.path.startsWith(`${root}/`)) continue;
          const hash = file.path.substring(root.length + 1).split('/')[0];
          if (/^[0-9a-f]{64}$/.test(hash)) unknown.add(hash);
        }
      }
    }
    const index = new Map<string, number | undefined>();
    for (const [key, physical] of byBook) {
      const [sourceId, bookId] = JSON.parse(key) as string[];
      const unknownOwner = unknown.has(await bookHash(sourceId, bookId)) || unknown.has(await legacyBookHash(sourceId, bookId));
      index.set(key, unknownOwner ? undefined : Array.from(physical.values()).reduce((sum, bytes) => sum + bytes, 0));
    }
    return index;
  }

  hasUnattributedReadingStorageFiles(snapshot: ReadingImageStorageSnapshot): boolean {
    const roots = [this.rootDirectory(), this.legacyRootDirectory()];
    for (const file of snapshot.files) {
      if (file.textOwner !== undefined || file.owners.length > 0) continue;
      for (const root of roots) {
        if (!file.path.startsWith(`${root}/`)) continue;
        const hash = file.path.substring(root.length + 1).split('/')[0];
        if (/^[0-9a-f]{64}$/.test(hash)) return true;
      }
    }
    return false;
  }

  async readingStorageCleanupReceipt(before: ReadingImageCleanupInventory): Promise<MangaStorageCleanup> {
    void readerHostFilesDirectory(this.context.filesDir);
    for (let attempt = 0; attempt < 2; attempt++) {
      const writeRevision = this.inFlightWriteRevision;
      const after = await this.readingInventory();
      const retained = new Set(after.map(file => file.physicalKey));
      const released = new Set<string>();
      const removedPaths = new Set<string>();
      let deletedBytes = 0;
      for (const file of before.files) {
        if (await statIfPresent(file.path) !== undefined) continue;
        removedPaths.add(file.path);
        if (!retained.has(file.physicalKey) && !released.has(file.physicalKey)) {
          released.add(file.physicalKey); deletedBytes += file.size;
        }
      }
      if (!this.closed && writeRevision === this.inFlightWriteRevision) {
        return { deletedBytes, deletedFiles: removedPaths.size };
      }
    }
    throw new Error('DOWNLOAD_STORAGE_INVENTORY_CHANGED');
  }

  async clearMangaRebuildableCache(scope?: MangaStorageScope): Promise<MangaStorageCleanup> {
    await this.loadMangaStorageAuthority();
    return this.mangaPolicyLane.enqueue(async (): Promise<MangaStorageCleanup> => {
      if (this.mangaRestoreRequests > 0 || this.mangaRestoreBlocked || this.closed) {
        return { deletedBytes: 0, deletedFiles: 0 };
      }
      const before = await this.mangaInventory();
      await this.evictMangaCandidates('clear', scope);
      const after = await this.mangaInventory();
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
      return { deletedBytes, deletedFiles };
    });
  }

  async mangaStorageCapacity(): Promise<MangaStorageCapacity> {
    return this.mangaStorageCapacityForPath(readerHostFilesDirectory(this.context.filesDir));
  }

  private async mangaStorageCapacityForPath(directory: string): Promise<MangaStorageCapacity> {
    await this.loadStoragePolicy();
    return computeMangaStorageCapacity(this.freeSpaceProbe, directory, this.configuredCacheLimitBytes);
  }

  async listMangaDownloadChapters(
    sourceId: string,
    bookId: string,
    isCurrent?: () => boolean): Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>> {
    assertNonBlankValue(sourceId, 'sourceId'); assertNonBlankValue(bookId, 'bookId');
    const epoch = this.mangaStorageEpoch;
    await this.loadMangaStorageAuthority();
    return this.mangaPolicyLane.enqueue(async (): Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>> => {
      const chapters = new Map<string, { sourceId: string; bookId: string; chapterId: string; }>();
      for (const owner of await this.mangaDownloadOwners(sourceId, bookId, undefined, epoch, isCurrent)) {
        chapters.set(JSON.stringify([owner.sourceId, owner.bookId, owner.chapterId]), {
          sourceId: owner.sourceId, bookId: owner.bookId, chapterId: owner.chapterId,
        });
      }
      return Array.from(chapters.values());
    });
  }

  async listMangaDownloadVersions(
    chapter: { sourceId: string; bookId: string; chapterId: string; },
    isCurrent?: () => boolean): Promise<string[]> {
    for (const value of [chapter.sourceId, chapter.bookId, chapter.chapterId]) assertNonBlankValue(value, 'manga storage identity');
    const epoch = this.mangaStorageEpoch;
    await this.loadMangaStorageAuthority();
    return this.mangaPolicyLane.enqueue(async (): Promise<string[]> => {
      const owners = await this.mangaDownloadOwners(chapter.sourceId, chapter.bookId, chapter.chapterId, epoch, isCurrent);
      return owners.map(owner => owner.contentVersion);
    });
  }

  async deleteMangaVersion(
    chapter: MangaStorageChapter,
    isCurrent?: () => boolean): Promise<boolean> {
    assertMangaStorageChapter(chapter);
    const epoch = this.mangaStorageEpoch;
    await this.loadMangaStorageAuthority();
    return this.mangaPolicyLane.enqueue(async (): Promise<boolean> => {
      this.assertMangaPolicyCurrent(epoch, isCurrent);
      const authority = this.mangaAuthority;
      if (authority === undefined || this.closed) return false;
      const key = mangaChapterKey(chapter);
      if (this.mangaBusy.has(key) || this.mangaClaiming.has(key) ||
        this.bookMutationTails.has(bookMutationKey(chapter.sourceId, chapter.bookId))) return false;
      const pending = (await authority.pending()).find(grant => mangaChapterKey(grant) === key);
      if (pending !== undefined) {
        return this.removeMangaGrant(pending, (): boolean => epoch === this.mangaStorageEpoch && isCurrent?.() !== false);
      }
      if (this.mangaEvicting.has(key)) return false;
      if (this.mangaDeletionFiles(chapter, await this.mangaInventory()) === undefined ||
        await authority.classify(chapter) !== 'cache') return false;
      this.assertMangaPolicyCurrent(epoch, isCurrent);
      if (this.mangaBusy.has(key) || this.bookMutationTails.has(bookMutationKey(chapter.sourceId, chapter.bookId))) return false;
      this.mangaClaiming.add(key);
      let grant: MangaStorageGrant | undefined;
      try { grant = await authority.claim(chapter); }
      finally { this.mangaClaiming.delete(key); }
      if (grant === undefined) return false;
      if (mangaChapterKey(grant) !== key || grant.grantToken.trim().length === 0) throw new Error('invalid manga eviction grant');
      return this.removeMangaGrant(grant, (): boolean => epoch === this.mangaStorageEpoch && isCurrent?.() !== false);
    });
  }

  private invalidateMangaBudgetInventory(): void {
    this.mangaInventoryRevision++;
    this.mangaBudgetInventory = undefined;
  }

  async recordMangaDisplayPublication(files?: MangaExternalFile[]): Promise<void> {
    if (files === undefined) { this.invalidateMangaBudgetInventory(); return; }
    for (const file of files) await this.recordMangaBudgetPath(file.path, file.owners, true);
  }

  private mangaPhysicalKey(stat: fileIo.Stat): string {
    return `${readerHostFilesDirectory(this.context.filesDir)}:${stat.ino}`;
  }

  /** Capture before a network request; a later clear/close cannot admit its bytes. */
  captureValidity(sourceId: string, bookId: string, isCurrent?: () => boolean): () => boolean {
    const key = bookMutationKey(sourceId, bookId);
    const generation = this.bookClearGenerations.get(key) ?? 0;
    const mangaEpoch = this.mangaStorageEpoch;
    return (): boolean => !this.closed && (this.bookClearGenerations.get(key) ?? 0) === generation &&
      (!this.mangaBooks.has(key) || (mangaEpoch === this.mangaStorageEpoch && this.mangaRestoreRequests === 0 && !this.mangaRestoreBlocked)) &&
      (isCurrent === undefined || isCurrent());
  }

  close(): void {
    this.closed = true;
    this.verifiedMangaIdentityPaths.clear();
    this.trimVerifiedDigests();
    this.invalidateMangaBudgetInventory();
  }

  trimVerifiedDigests(): void {
    this.digestProofEpoch++;
    this.verifiedDigests.clear();
  }

  async loadResource(
    identity: ReadingImageCacheIdentity,
    isCurrent: () => boolean = this.captureValidity(identity.sourceId, identity.bookId),
  ): Promise<Uint8Array | undefined> {
    assertResourceIdentity(identity);
    const requested = copyResourceIdentity(identity);
    const manga = requested.mangaDecodeRevision !== undefined;
    const unpin = this.beginMangaOperation(requested);
    let migrateOrdinal = false;
    try {
      if (manga) await this.assertMangaAdmission(requested);
      const result = await this.withCurrentBook(requested, isCurrent, async (): Promise<Uint8Array | undefined> => {
        const directory = await this.chapterDirectory(requested);
        const hash = await resourceHash(requested);
        const path = `${directory}/${hash}.bin`;
        const revoked = `${await this.clearMarkerPath(requested.sourceId, requested.bookId)}.legacy-revoked`;
        let bytes: Uint8Array | undefined;
        if (manga) {
          const ordinal = await this.ordinalChapterDirectory(requested);
          const profile = mangaCacheProfile(requested.mangaDecodeRevision);
          bytes = await this.readMangaResourceBytes(requested, directory, path, isCurrent);
          if (bytes === undefined && directory !== ordinal) {
            const manifest = await this.readValidManifest(ordinal, CACHE_FORMAT_VERSION, profile, isCurrent, true);
            if (manifest?.manga === true && sameChapterIdentity(manifest, requested) && manifest.resourceHashes.includes(hash)) {
              bytes = await this.readMangaResourceBytes(requested, ordinal, `${ordinal}/${hash}.bin`, isCurrent);
              migrateOrdinal = bytes !== undefined;
            }
          }
          if (bytes === undefined && profile !== undefined) {
            const oldKey = await legacyMangaResourceHash(requested);
            if (await validResourceFile(`${directory}/${oldKey}.bin`) || await validResourceFile(`${ordinal}/${oldKey}.bin`)) {
              assertOperationCurrent(isCurrent);
              throw new Error('READING_IMAGE_REPROCESS_REQUIRED');
            }
          }
        } else if (!(await fileIo.access(revoked)) || await this.ownsTextResource(requested)) {
          bytes = await readRawResourceBytes(path, isCurrent);
        }
        if (bytes === undefined && !(await fileIo.access(revoked))) {
          // A legacy ordinal alone is never proof: require the same chapter/version and exact resource hash.
          const legacyPath = await this.legacyResourcePath(requested);
          if (legacyPath !== undefined) bytes = await readRawResourceBytes(legacyPath, isCurrent);
          if (bytes !== undefined) {
            await ensureDirectory(directory);
            await this.assertWriteCapacity(directory, bytes.byteLength);
            if (!manga) await this.recordTextResourceOwnership(requested, isCurrent);
            await this.writeAtomicBytes(path, bytes, isCurrent);
          }
        }
        assertOperationCurrent(isCurrent);
        return bytes;
      });
      if (migrateOrdinal && result !== undefined) await this.migrateMangaResource(requested, result, isCurrent);
      return result;
    } finally { unpin(); }
  }

  private async legacyResourcePath(identity: ReadingImageCacheIdentity): Promise<string | undefined> {
    if (!hasUnambiguousLegacyResourceIdentity(identity)) return undefined;
    const directory = await this.legacyChapterDirectory(identity);
    const manifest = await this.readValidManifest(directory, LEGACY_CACHE_FORMAT_VERSION);
    const hash = await legacyResourceHash(identity);
    return manifest !== undefined && sameChapterIdentity(manifest, identity) && manifest.resourceHashes.includes(hash)
      ? `${directory}/${hash}.bin` : undefined;
  }

  /** Every normal read or mutation settles any prior durable clear under the same book lane. */
  private withCurrentBook<T>(identity: ReadingImageChapterIdentity, current: () => boolean, work: () => Promise<T>): Promise<T> {
    return this.enqueueBookMutation(bookMutationKey(identity.sourceId, identity.bookId), async (): Promise<T> => {
      assertOperationCurrent(current);
      await this.finishPendingClear(identity.sourceId, identity.bookId);
      return work();
    });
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
    if (this.mangaRestoreRequests > 0 || this.mangaRestoreBlocked) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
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

  private async migrateMangaResource(identity: ReadingImageCacheIdentity, bytes: Uint8Array, valid: () => boolean): Promise<void> {
    const chapter = mangaChapterOfIdentity(identity);
    const reservation = chapter === undefined ? undefined : await this.reserveExternalWrite(chapter, bytes.byteLength + this.mangaIdentityBytes(chapter).byteLength + 64, identity.priority);
    try {
      await this.enqueueBookMutation(bookMutationKey(identity.sourceId, identity.bookId), async (): Promise<void> => {
        const directory = await this.chapterDirectory(identity);
        const path = `${directory}/${await resourceHash(identity)}.bin`;
        await ensureDirectory(directory);
        if (chapter !== undefined) await this.ensureMangaIdentityWritten(directory, chapter, valid);
        await this.assertWriteCapacity(directory, bytes.byteLength, chapter !== undefined);
        await this.writeAtomicBytes(path, bytes, valid, chapter);
        await this.writeAtomicBytes(`${path}.sha256`, new util.TextEncoder().encodeInto(await sha256Bytes(bytes)), valid, chapter);
      });
    } finally { reservation?.release(); }
  }

  private async ensureMangaIdentityWritten(
    directory: string,
    chapter: MangaStorageChapter,
    isCurrent: () => boolean): Promise<void> {
    const identityPath = `${directory}/manga-identity.json`;
    if (this.verifiedMangaIdentityPaths.has(identityPath)) return;
    let validExisting = false;
    if (await fileIo.access(identityPath)) {
      try {
        const value = await this.readMangaChapterIdentity(identityPath, isCurrent);
        validExisting = mangaChapterKey(value) === mangaChapterKey(chapter);
      } catch (_) {
        validExisting = false;
      }
    }
    if (!validExisting) {
      await this.writeAtomicBytes(identityPath, this.mangaIdentityBytes(chapter), isCurrent, chapter);
    }
    this.verifiedMangaIdentityPaths.add(identityPath);
  }

  private async readMangaChapterIdentity(path: string, current: () => boolean): Promise<MangaStorageChapter> {
    const raw = await readMangaMetadataBytes(path, MANGA_IDENTITY_METADATA_BYTES, current);
    const value = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(raw)) as MangaStorageChapter;
    assertMangaStorageChapter(value);
    return value;
  }

  private mangaIdentityBytes(chapter: MangaStorageChapter): Uint8Array {
    return new util.TextEncoder().encodeInto(JSON.stringify(chapter));
  }

  async storeResource(
    identity: ReadingImageCacheIdentity,
    bytes: Uint8Array,
    isCurrent: () => boolean = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    assertResourceIdentity(identity);
    if (bytes.length === 0 || bytes.length > MAX_READING_IMAGE_BYTES) {
      throw new Error(`offline reading image must contain 1..${MAX_READING_IMAGE_BYTES} bytes`);
    }
    const requestedIdentity = copyResourceIdentity(identity);
    const payload = bytes.slice();
    const chapter = mangaChapterOfIdentity(requestedIdentity);
    const identityBytes = chapter === undefined ? undefined : this.mangaIdentityBytes(chapter);
    const reservation = chapter === undefined ? undefined : await this.reserveExternalWrite(chapter,
      payload.byteLength + (identityBytes?.byteLength ?? 0) + 64, identity.priority);
    const unpin = chapter === undefined ? this.beginMangaOperation(requestedIdentity) : (): void => {};
    try { await this.withCurrentBook(requestedIdentity, isCurrent, async (): Promise<void> => {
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
      if (chapter !== undefined) {
        const digest = await sha256Bytes(payload);
        await this.writeAtomicBytes(`${path}.sha256`, new util.TextEncoder().encodeInto(digest), isCurrent, chapter);
        const fingerprint = await readResourceFingerprint(path);
        if (fingerprint !== undefined) this.verifiedDigests.put(path, { fingerprint, digest });
      }
    }); } finally { unpin(); reservation?.release(); }
  }

  async removeResource(
    identity: ReadingImageCacheIdentity,
    isCurrent: () => boolean = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    assertResourceIdentity(identity);
    const requestedIdentity = copyResourceIdentity(identity);
    const unpin = this.beginMangaOperation(requestedIdentity);
    try { await this.assertMangaAdmission(requestedIdentity);
      await this.withCurrentBook(requestedIdentity, isCurrent, async (): Promise<void> => {
      const path = await this.resourcePath(requestedIdentity);
      this.verifiedDigests.remove(path);
      await this.unlinkIfPresent(path);
      await this.unlinkIfPresent(`${path}.sha256`);
      // Do not permit a corrupt migrated resource to be loaded again from v1.
      const legacyPath = await this.legacyResourcePath(requestedIdentity);
      if (legacyPath !== undefined) await this.unlinkIfPresent(legacyPath);
    }); } finally { unpin(); }
  }

  async markChapterComplete(
    chapter: ReadingImageChapterIdentity,
    resources: ReadingImageCacheIdentity[],
    isCurrent: () => boolean = this.captureValidity(chapter.sourceId, chapter.bookId)): Promise<void> {
    assertChapterIdentity(chapter);
    const requestedChapter = copyChapterIdentity(chapter);
    const requestedResources = resources.map(copyResourceIdentity);
    const mangaChapter = mangaChapterOfIdentity(requestedChapter);
    const identityBytes = mangaChapter === undefined ? undefined : this.mangaIdentityBytes(mangaChapter);
    const reservation = mangaChapter === undefined ? undefined : await this.reserveExternalWrite(mangaChapter,
      (identityBytes?.byteLength ?? 0) * 2 + requestedResources.length * 220 + 1024, chapter.priority);
    const unpin = mangaChapter === undefined ? this.beginMangaOperation(requestedChapter) : (): void => {};
    try { await this.withCurrentBook(requestedChapter, isCurrent, async (): Promise<void> => {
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
    const requestedChapter = copyChapterIdentity(chapter);
    const isCurrent = this.captureValidity(chapter.sourceId, chapter.bookId);
    const unpin = this.beginMangaOperation(requestedChapter);
    try {
      await this.assertMangaAdmission(requestedChapter);
      return await this.withCurrentBook(requestedChapter, isCurrent, async (): Promise<boolean> => {
        const profile = mangaCacheProfile(requestedChapter.mangaDecodeRevision);
        let value = await this.readValidManifest(await this.chapterDirectory(requestedChapter), CACHE_FORMAT_VERSION,
          profile, isCurrent, requestedChapter.mangaDecodeRevision !== undefined);
        if (value === undefined && mangaChapterOfIdentity(requestedChapter) !== undefined) value = await this.readValidManifest(
          await this.ordinalChapterDirectory(requestedChapter), CACHE_FORMAT_VERSION, profile, isCurrent, true);
        assertOperationCurrent(isCurrent);
        return value !== undefined && sameChapterIdentity(value, requestedChapter) &&
          (value.manga !== true || requestedChapter.mangaDecodeRevision !== undefined);
      });
    } finally { unpin(); }
  }

  private async readValidManifest(directory: string, formatVersion: number, profile?: string,
    isCurrent: () => boolean = (): boolean => !this.closed, manga: boolean = false): Promise<ReadingImageChapterManifest | undefined> {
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
    isCurrent: () => boolean = (): boolean => !this.closed): Promise<boolean> {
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

  private async finishPendingClear(sourceId: string, bookId: string): Promise<void> {
    await this.finishPendingChapterClears(sourceId, bookId);
    const marker = await this.clearMarkerPath(sourceId, bookId);
    if (!(await fileIo.access(marker))) return;
    await this.clearTextOrdinals(sourceId, bookId);
    await this.writeAtomicBytes(`${marker}.legacy-revoked`, new util.TextEncoder().encodeInto('cleared'));
    await this.unlinkIfPresent(marker);
  }

  private async ownsTextResource(identity: ReadingImageCacheIdentity): Promise<boolean> {
    const directory = await this.chapterDirectory(identity);
    const hash = await resourceHash(identity);
    for (const fileName of ['manifest.json', 'text-identity.json']) {
      const value = await readTextManifestIdentity(directory, CACHE_FORMAT_VERSION, (): boolean => !this.closed, fileName, true);
      if (value !== undefined && isTextOwnershipManifest(value) && sameChapterIdentity(value, identity) &&
        (fileName !== 'text-identity.json' || value.cacheOwner === TEXT_CACHE_OWNER) && value.resourceHashes.indexOf(hash) >= 0) return true;
    }
    return false;
  }

  /** Partial writes need durable ownership without publishing completion. */
  private async recordTextResourceOwnership(identity: ReadingImageCacheIdentity, current: () => boolean): Promise<void> {
    const directory = await this.chapterDirectory(identity);
    if (await containsMangaManifest(directory, (): boolean => !this.closed)) throw new Error('text image cache cannot overwrite manga ownership');
    const previous = await readTextManifestIdentity(directory, CACHE_FORMAT_VERSION, (): boolean => !this.closed, 'text-identity.json', true);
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
    return chapter === undefined ? this.ordinalChapterDirectory(identity) : this.mangaChapterDirectory(chapter);
  }

  private async mangaChapterDirectory(chapter: MangaStorageChapter): Promise<string> {
    return `${this.rootDirectory()}/${await bookHash(chapter.sourceId, chapter.bookId)}/.manga/` +
      `${await sha256Text(chapter.chapterId)}/${await sha256Text(chapter.contentVersion)}`;
  }

  private async ordinalChapterDirectory(identity: ReadingImageChapterIdentity): Promise<string> {
    return `${this.rootDirectory()}/${await bookHash(identity.sourceId, identity.bookId)}/` +
      `${identity.chapterIndex}/${await sha256Text(identity.contentVersion)}`;
  }

  private async isMangaBook(sourceId: string, bookId: string): Promise<boolean> {
    const key = bookMutationKey(sourceId, bookId);
    if (this.mangaBooks.has(key)) return true;
    const directory = `${this.rootDirectory()}/${await bookHash(sourceId, bookId)}`;
    if (await fileIo.access(`${directory}/.manga`) || await containsMangaManifest(directory, (): boolean => !this.closed) ||
      await containsMangaManifest(`${this.legacyRootDirectory()}/${await legacyBookHash(sourceId, bookId)}`, (): boolean => !this.closed)) {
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

  private enqueueBookMutation<T>(key: string, operation: () => Promise<T>): Promise<T> {
    this.inFlightWriteRevision += 1;
    const previous = this.bookMutationTails.get(key) ?? Promise.resolve();
    const task = previous.catch((): void => {}).then(operation);
    const settled = task.then((): void => {}, (): void => {});
    this.bookMutationTails.set(key, settled);
    return task.finally((): void => {
      this.inFlightWriteRevision += 1;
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
    const existing = this.inFlightWrites.get(path);
    if (existing !== undefined) {
      return existing;
    }
    const operation = this.enqueueWrite(async (): Promise<void> => {
      const inventoried = path.startsWith(`${this.rootDirectory()}/`) || path.startsWith(`${this.legacyRootDirectory()}/`);
      try { await this.performAtomicWrite(path, bytes, isCurrent); }
      catch (error) { if (inventoried) this.invalidateMangaBudgetInventory(); throw error; }
      if (owner !== undefined) await this.recordMangaBudgetPath(path, [owner], false);
      else if (inventoried) this.invalidateMangaBudgetInventory();
    });
    this.inFlightWriteRevision += 1;
    this.inFlightWrites.set(path, operation);
    try {
      await operation;
    } finally {
      if (this.inFlightWrites.get(path) === operation) {
        this.inFlightWrites.delete(path);
        this.inFlightWriteRevision += 1;
      }
    }
  }

  private enqueueWrite(operation: () => Promise<void>): Promise<void> {
    const lane = this.nextWriteLane % 2 === 0 ? this.writeLaneA : this.writeLaneB;
    this.nextWriteLane += 1;
    return lane.enqueue(operation);
  }

  private async performAtomicWrite(path: string, bytes: Uint8Array, isCurrent?: () => boolean): Promise<void> {
    this.nextTemporaryFile += 1;
    await performAtomicFileWrite(path, `${path}.tmp-${this.nextTemporaryFile}`, bytes, isCurrent);
  }

  private async assertWriteCapacity(directory: string, writeBytes: number, manga: boolean = false): Promise<void> {
    const mangaCapacity = manga ? await this.mangaStorageCapacityForPath(directory) : undefined;
    const free = mangaCapacity?.freeBytes ?? await this.freeSpaceProbe.getFreeBytes(directory);
    const reserve = mangaCapacity?.systemReserveBytes ?? MIN_READING_IMAGE_FREE_RESERVE_BYTES;
    try {
      assertReadingOfflineWriteCapacity(free, manga ? Math.max(writeBytes, this.mangaReservedBytes) : writeBytes, reserve);
    } catch (error) {
      if (error instanceof ReadingOfflineMaterializationError && error.code === 'storage_full') {
        throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
      }
      throw error;
    }
  }

  private async unlinkIfPresent(path: string): Promise<void> {
    this.verifiedMangaIdentityPaths.delete(path);
    try {
      await fileIo.unlink(path);
      this.inFlightWriteRevision += 1;
    } catch (error) {
      if (!isNotFoundError(error)) { this.invalidateMangaBudgetInventory(); throw error; }
    }
    this.mangaBudgetFileRemoved(path);
  }

  private async clearCapturedTextFiles(
    sourceId: string,
    bookId: string,
    chapterIndex: number,
    captured: ReadingImageCleanupFile[],
    current?: () => boolean): Promise<void> {
    const currentRoot = `${this.rootDirectory()}/${await bookHash(sourceId, bookId)}/${chapterIndex}/`;
    const legacy = `${this.legacyRootDirectory()}/${await legacyBookHash(sourceId, bookId)}/${chapterIndex}/`;
    const currentFile = /^[0-9a-f]{64}\/(?:manifest\.json|text-identity\.json|[0-9a-f]{64}\.bin)$/;
    const legacyFile = /^(?:manifest\.json|[0-9a-f]{64}\.bin)$/;
    for (const file of captured) {
      if (!(file.path.startsWith(currentRoot) && currentFile.test(file.path.substring(currentRoot.length))) &&
        !(file.path.startsWith(legacy) && legacyFile.test(file.path.substring(legacy.length)))) {
        throw new Error('TEXT_CACHE_CLEANUP_FILE_IDENTITY_INVALID');
      }
    }
    const ordered = captured.slice().sort((a, b) => Number(a.path.endsWith('.json')) - Number(b.path.endsWith('.json')));
    for (const file of ordered) {
      const stat = await statIfPresent(file.path);
      if (stat === undefined || !stat.isFile() || this.mangaPhysicalKey(stat) !== file.physicalKey ||
        stat.size !== file.size || typeof stat.mtimeNs !== 'bigint' || stat.mtimeNs.toString() !== file.mtime) continue;
      if (current?.() === false) throw new Error('TEXT_CACHE_CLEANUP_PROTECTION_CHANGED');
      this.verifiedDigests.remove(file.path);
      try { await fileIo.unlink(file.path); }
      catch (error) { if (!isNotFoundError(error)) throw error; }
    }
  }

  private async clearOwnedTextDirectory(
    directory: string,
    formatVersion: number,
    sourceId: string,
    bookId: string,
    ordinal: string,
    version?: string,
  ): Promise<void> {
    if (await containsMangaManifest(directory, (): boolean => !this.closed)) return;
    const files = formatVersion === CACHE_FORMAT_VERSION ? ['manifest.json', 'text-identity.json'] : ['manifest.json'];
    const ownedFiles: string[] = [];
    const hashes: Set<string> = new Set<string>();
    for (const fileName of files) {
      const value = await readTextManifestIdentity(directory, formatVersion, (): boolean => !this.closed, fileName, true);
      if (value === undefined || !isTextOwnershipManifest(value) || value.sourceId !== sourceId || value.bookId !== bookId ||
        `${value.chapterIndex}` !== ordinal || (version !== undefined && await sha256Text(value.contentVersion) !== version) ||
        (fileName === 'text-identity.json' && value.cacheOwner !== TEXT_CACHE_OWNER)) continue;
      ownedFiles.push(fileName);
      for (const hash of value.resourceHashes) hashes.add(hash);
    }
    if (ownedFiles.length === 0) return;
    for (const hash of hashes) {
      const path = `${directory}/${hash}.bin`;
      if ((await statIfPresent(path))?.isFile() === true) await this.unlinkIfPresent(path);
    }
    for (const fileName of ownedFiles) await this.unlinkIfPresent(`${directory}/${fileName}`);
    await removeEmptyDirectory(directory);
  }

  private async finishPendingChapterClears(sourceId: string, bookId: string): Promise<void> {
    const clearRoot = `${this.rootDirectory()}/.clear`;
    const entries = await listFileIfPresent(clearRoot);
    if (entries.length === 0) return;
    const prefix = `${await bookHash(sourceId, bookId)}.pending.chapter-`;
    for (const name of entries) {
      if (!name.startsWith(prefix)) continue;
      const ordinal = name.substring(prefix.length);
      if (!/^(0|[1-9][0-9]*)$/.test(ordinal)) continue;
      await this.clearTextOrdinals(sourceId, bookId, ordinal);
      await this.unlinkIfPresent(`${clearRoot}/${name}`);
    }
  }

  private async clearTextOrdinals(sourceId: string, bookId: string, selected?: string): Promise<void> {
    const book = `${this.rootDirectory()}/${await bookHash(sourceId, bookId)}`;
    const legacy = `${this.legacyRootDirectory()}/${await legacyBookHash(sourceId, bookId)}`;
    for (const directory of [book, legacy]) {
      const current = directory === book;
      if (selected === undefined && (await statIfPresent(directory))?.isDirectory() !== true) continue;
      for (const ordinal of selected === undefined ? await listFileIfPresent(directory) : [selected]) {
        if (!/^(0|[1-9][0-9]*)$/.test(ordinal)) continue;
        const chapter = `${directory}/${ordinal}`;
        if ((await statIfPresent(chapter))?.isDirectory() !== true) continue;
        if (!current) {
          await this.clearOwnedTextDirectory(chapter, LEGACY_CACHE_FORMAT_VERSION, sourceId, bookId, ordinal);
          continue;
        }
        for (const version of await listFileIfPresent(chapter)) {
          if (!/^[0-9a-f]{64}$/.test(version)) continue;
          const path = `${chapter}/${version}`;
          if ((await statIfPresent(path))?.isDirectory() !== true) continue;
          if (selected !== undefined) {
            for (const proof of this.verifiedDigests.keys()) {
              if (proof.startsWith(`${path}/`)) this.verifiedDigests.remove(proof);
            }
          }
          await this.clearOwnedTextDirectory(path, CACHE_FORMAT_VERSION, sourceId, bookId, ordinal, version);
        }
        await removeEmptyDirectory(chapter);
      }
      if (selected === undefined) await removeEmptyDirectory(directory);
    }
  }

  private async readingInventory(): Promise<ReadingInventoryFile[]> {
    const text: ReadingInventoryFile[] = [];
    const paths = new Map<string, ReadingInventoryFile>();
    for (const file of await this.mangaInventory(text)) {
      if (!paths.has(file.path)) paths.set(file.path, file);
    }
    for (const file of text) paths.set(file.path, file);
    return Array.from(paths.values());
  }

  private async textOwnership(directory: string, names: string[]): Promise<Map<string, ReadingTextStorageChapter>> {
    const files = new Map<string, ReadingTextStorageChapter>();
    for (const name of ['manifest.json', 'text-identity.json']) {
      if (!names.includes(name)) continue;
      const partial = name === 'text-identity.json';
      const formats = partial ? [CACHE_FORMAT_VERSION] : [CACHE_FORMAT_VERSION, LEGACY_CACHE_FORMAT_VERSION];
      const value = await readTextManifestIdentityAnyVersion(directory, formats, (): boolean => !this.closed, name, true, true);
      if (value === undefined || !isTextOwnershipManifest(value) || (partial && value.cacheOwner !== TEXT_CACHE_OWNER)) continue;
      const expected = value.formatVersion === CACHE_FORMAT_VERSION ?
        await this.ordinalChapterDirectory(value) : await this.legacyChapterDirectory(value);
      if (directory !== expected) continue;
      const owner: ReadingTextStorageChapter = {
        sourceId: value.sourceId, bookId: value.bookId, chapterIndex: value.chapterIndex,
      };
      files.set(name, owner);
      for (const hash of value.resourceHashes) files.set(`${hash}.bin`, owner);
    }
    return files;
  }

  private assertMangaPolicyCurrent(
    epoch: number,
    isCurrent?: () => boolean): void {
    if (this.mangaRestoreRequests > 0 || this.mangaRestoreBlocked) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
    assertOperationCurrent((): boolean => !this.closed && epoch === this.mangaStorageEpoch && isCurrent?.() !== false);
  }

  private async loadStoragePolicy(): Promise<void> {
    if (this.storagePolicyReady === undefined) this.storagePolicyReady = this.readStoragePolicy();
    const work = this.storagePolicyReady;
    try { await work; }
    catch (error) {
      if (this.storagePolicyReady === work) this.storagePolicyReady = undefined;
      throw error;
    }
  }

  private async readStoragePolicy(): Promise<void> {
    const path = `${readerHostFilesDirectory(this.context.filesDir)}/reader-offline/storage-policy.json`;
    let bytes: Uint8Array;
    try {
      if (!(await fileIo.access(path))) return;
      bytes = await readMangaMetadataBytes(path, MANGA_IDENTITY_METADATA_BYTES, (): boolean => !this.closed);
    } catch (error) {
      if (isNotFoundError(error) || (error instanceof Error && error.message === 'MANGA_ATOMIC_PAYLOAD_BUDGET')) return;
      throw error;
    }
    try {
      const value = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes)) as
        { version: number; limitMb?: number; cleanupAfterDays: number; };
      if (value.version !== 1 || (value.limitMb !== undefined &&
        (!Number.isSafeInteger(value.limitMb) || value.limitMb < 128 || value.limitMb > 10 * 1024)) ||
        !Number.isSafeInteger(value.cleanupAfterDays) || value.cleanupAfterDays < 1 || value.cleanupAfterDays > 365) return;
      this.configuredCacheLimitBytes = value.limitMb === undefined ? undefined : value.limitMb * 1024 * 1024;
      this.configuredCleanupTtlSeconds = value.cleanupAfterDays * 24 * 60 * 60;
    } catch (_) { /* Damaged settings use the safe volume default, never a guessed budget. */ }
  }

  private async persistStoragePolicy(
    limitMb: number | undefined,
    cleanupAfterDays: number,
  ): Promise<void> {
    await this.loadStoragePolicy();
    await this.mangaPolicyLane.enqueue(async (): Promise<void> => {
      if (this.closed) throw new Error('MANGA_CACHE_CLOSED');
      const directory = `${readerHostFilesDirectory(this.context.filesDir)}/reader-offline`;
      await ensureDirectory(directory);
      await this.writeAtomicBytes(`${directory}/storage-policy.json`, new util.TextEncoder().encodeInto(
        JSON.stringify({ version: 1, limitMb, cleanupAfterDays })));
      this.configuredCacheLimitBytes = limitMb === undefined ? undefined : limitMb * 1024 * 1024;
      this.configuredCleanupTtlSeconds = cleanupAfterDays * 24 * 60 * 60;
      this.mangaLastForegroundCheck = 0;
    });
  }

  private async configureStoragePolicy(
    limitMb: number,
    cleanupAfterDays: number,
  ): Promise<void> {
    if (!Number.isSafeInteger(limitMb) || limitMb < 128 || limitMb > 10 * 1024 ||
      !Number.isSafeInteger(cleanupAfterDays) || cleanupAfterDays < 1 || cleanupAfterDays > 365) {
      throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
    }
    await this.persistStoragePolicy(limitMb, cleanupAfterDays);
  }

  private async maintainMangaExpiry(scope?: MangaStorageScope): Promise<void> {
    await this.loadStoragePolicy();
    const requestedScope = scope === undefined ? '' : JSON.stringify([scope.sourceId, scope.bookId]);
    while (!this.closed) {
      const ttlSeconds = this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS;
      const previous = this.mangaExpiryTask;
      if (previous !== undefined) {
        const previousTtl = this.mangaExpiryTaskTtlSeconds;
        const previousScope = this.mangaExpiryTaskScope;
        await previous;
        if (previousTtl === (this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS) &&
          (previousScope.length === 0 || previousScope === requestedScope)) return;
        continue;
      }
      const task = this.runMangaExpiry(scope, ttlSeconds);
      this.mangaExpiryTask = task;
      this.mangaExpiryTaskTtlSeconds = ttlSeconds;
      this.mangaExpiryTaskScope = requestedScope;
      const finish = (): void => {
        if (this.mangaExpiryTask !== task) return;
        this.mangaExpiryTask = undefined;
        this.mangaExpiryTaskTtlSeconds = undefined;
        this.mangaExpiryTaskScope = '';
      };
      void task.then(finish, finish);
      await task;
      if (ttlSeconds === (this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS)) return;
    }
  }

  private async runMangaExpiry(
    scope: MangaStorageScope | undefined,
    ttlSeconds: number,
  ): Promise<void> {
    await this.loadMangaStorageAuthority();
    const epoch = this.mangaStorageEpoch;
    const ready = await this.mangaPolicyLane.enqueue(async (): Promise<boolean> => {
      if (this.closed || this.mangaRestoreRequests > 0 || epoch !== this.mangaStorageEpoch ||
        ttlSeconds !== (this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS)) return false;
      if (this.mangaRestoreBlocked) await this.reconcileMangaRestore();
      const elapsed = Date.now() - this.mangaLastForegroundCheck;
      return this.mangaLastForegroundCheck === 0 || elapsed < 0 || elapsed >= MANGA_FOREGROUND_CHECK_MS;
    });
    if (!ready || ttlSeconds !== (this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS)) return;
    await this.evictMangaCandidates('expiry', scope, undefined, true);
    if (scope === undefined && !this.closed && epoch === this.mangaStorageEpoch && this.mangaRestoreRequests === 0 &&
      ttlSeconds === (this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS)) {
      this.mangaLastForegroundCheck = Date.now();
    }
  }

  private async mangaDownloadOwners(
    sourceId: string,
    bookId: string,
    chapterId: string | undefined,
    epoch: number,
    isCurrent?: () => boolean): Promise<MangaStorageChapter[]> {
    this.assertMangaPolicyCurrent(epoch, isCurrent);
    const authority = this.mangaAuthority;
    if (authority === undefined) return [];
    const owners = new Map<string, MangaStorageChapter>();
    for (const file of await this.mangaInventory()) for (const owner of file.owners) {
      if (owner.sourceId === sourceId && owner.bookId === bookId && (chapterId === undefined || owner.chapterId === chapterId)) {
        owners.set(mangaChapterKey(owner), owner);
      }
    }
    const downloads: MangaStorageChapter[] = [];
    for (const owner of owners.values()) {
      this.assertMangaPolicyCurrent(epoch, isCurrent);
      if (await authority.classify(owner) === 'download') downloads.push(owner);
    }
    this.assertMangaPolicyCurrent(epoch, isCurrent);
    return downloads;
  }

  private isActiveWriteOrStagingPath(path: string): boolean {
    if (this.inFlightWrites.has(path)) return true;
    const tmpIdx = path.indexOf('.tmp-');
    return tmpIdx >= 0 && this.inFlightWrites.has(path.slice(0, tmpIdx));
  }

  private async mangaInventory(text?: ReadingInventoryFile[]): Promise<MangaInventoryFile[]> {
    const result: MangaInventoryFile[] = [];
    for (const root of [this.rootDirectory(), this.legacyRootDirectory()]) {
      await this.scanFiles(root, [], false, result, text);
    }
    for (const file of await this.mangaExternal?.inventory() ?? []) {
      if (!file.path.startsWith(`${readerHostFilesDirectory(this.context.filesDir)}/`) || file.path.split('/').includes('..')) {
        throw new Error('manga external path escapes app storage');
      }
      const stat = await statIfPresent(file.path);
      if (stat?.isFile() !== true) continue;
      result.push({
        path: file.path, owners: file.owners, live: file.live, size: stat.size,
        physicalKey: this.mangaPhysicalKey(stat), mtime: String(stat.mtimeNs), external: true,
      });
    }
    return result;
  }

  private async scanFiles(directory: string, owners: MangaStorageChapter[], identityCorrupt: boolean,
    manga: MangaInventoryFile[] | undefined, text?: ReadingInventoryFile[]): Promise<void> {
    const names = await listFileIfPresent(directory);
    if (names.length === 0) return;
    if (manga !== undefined) {
      if (names.includes('manga-identity.json')) {
        try {
          const value = await this.readMangaChapterIdentity(`${directory}/manga-identity.json`, (): boolean => !this.closed);
          const expected = await this.mangaChapterDirectory(value);
          owners = directory === expected ? [value] : [];
          identityCorrupt = false;
        } catch (_) {
          owners = [];
          identityCorrupt = true;
        }
      } else if (owners.length === 0 && names.includes('manifest.json')) {
        const manifest = await readDiskManifestIdentityAnyVersion(
          directory, [CACHE_FORMAT_VERSION, LEGACY_CACHE_FORMAT_VERSION], (): boolean => !this.closed, undefined, true, true,
        );
        if (manifest !== undefined && manifest.manga !== true) manga = undefined;
      }
    }
    if (manga === undefined && text === undefined) return;
    const textFiles = text === undefined ? undefined : await this.textOwnership(directory, names);
    for (const name of names) {
      const path = `${directory}/${name}`;
      const stat = await statIfPresent(path);
      if (stat?.isDirectory() === true) {
        const nestedText = name === '.manga' || name === '.clear' ? undefined : text;
        if (manga !== undefined || nestedText !== undefined) {
          await this.scanFiles(path, owners, identityCorrupt, manga, nestedText);
        }
      } else if (stat?.isFile() === true) {
        const textOwner = textFiles?.get(name);
        const physicalKey = this.mangaPhysicalKey(stat);
        const mtime = String(stat.mtimeNs);
        if (manga !== undefined) {
          const file: MangaInventoryFile = { path, owners, live: false, size: stat.size, physicalKey, mtime, external: false };
          if (identityCorrupt) file.identityCorrupt = true;
          manga.push(file);
        }
        if (textOwner !== undefined) {
          text?.push({ path, textOwner, owners: [], live: false, size: stat.size, physicalKey, mtime, external: false });
        }
      }
    }
  }

  private async mangaInventoryForBudget(): Promise<MangaInventoryFile[]> {
    const external = this.mangaExternal;
    if (external !== undefined && external.tracksPublishedFiles !== true) return this.mangaInventory();
    const cached = this.mangaBudgetInventory;
    const now = Date.now();
    const epoch = this.mangaStorageEpoch;
    if (cached !== undefined && cached.epoch === epoch && now >= cached.calibratedAt &&
      now - cached.calibratedAt <= MANGA_BUDGET_CALIBRATION_MS) return Array.from(cached.files.values());
    const revision = this.mangaInventoryRevision;
    const files = await this.mangaInventory();
    if (!this.closed && epoch === this.mangaStorageEpoch && revision === this.mangaInventoryRevision) {
      const byPath = new Map<string, MangaInventoryFile>();
      for (const file of files) byPath.set(file.path, file);
      this.mangaBudgetInventory = { epoch, calibratedAt: now, files: byPath };
    }
    return files;
  }

  private async readMangaBudget(): Promise<MangaBudgetReading> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const revision = this.mangaInventoryRevision;
      const buckets = await computeMangaStorageBuckets(this.mangaAuthority, await this.mangaInventoryForBudget());
      const capacity = await this.mangaStorageCapacity();
      if (revision === this.mangaInventoryRevision) return { buckets, capacity, revision };
    }
    throw new Error('MANGA_CACHE_INVENTORY_CHANGED');
  }

  private async recordMangaBudgetPath(
    path: string,
    owners: MangaStorageChapter[],
    external: boolean,
  ): Promise<void> {
    this.mangaInventoryRevision++;
    const inventory = this.mangaBudgetInventory;
    if (inventory === undefined) return;
    try {
      if (!path.startsWith(`${readerHostFilesDirectory(this.context.filesDir)}/`) || path.split('/').includes('..')) {
        this.invalidateMangaBudgetInventory();
        return;
      }
      const stat = await statIfPresent(path);
      if (this.mangaBudgetInventory !== inventory) return;
      if (stat === undefined || !stat.isFile()) { this.invalidateMangaBudgetInventory(); return; }
      if (!external && path.endsWith('/manga-identity.json') && inventory.files.get(path)?.owners.length !== 1) {
        const prefix = path.slice(0, path.lastIndexOf('/') + 1);
        for (const knownPath of inventory.files.keys()) {
          if (knownPath !== path && knownPath.startsWith(prefix)) { this.invalidateMangaBudgetInventory(); return; }
        }
      }
      inventory.files.set(path, {
        path, owners, live: false, size: stat.size,
        physicalKey: this.mangaPhysicalKey(stat), mtime: String(stat.mtimeNs), external,
      });
      this.mangaInventoryRevision++;
    } catch (_) { this.invalidateMangaBudgetInventory(); }
  }

  private mangaBudgetFileRemoved(path: string): void {
    this.mangaInventoryRevision++;
    const files = this.mangaBudgetInventory?.files;
    files?.delete(path);
    if (files !== undefined && path.endsWith('/manga-identity.json')) {
      const prefix = path.slice(0, path.lastIndexOf('/') + 1);
      for (const knownPath of files.keys()) {
        if (knownPath.startsWith(prefix)) { this.invalidateMangaBudgetInventory(); return; }
      }
    }
  }

  private async removeMangaInventoryFiles(
    files: MangaExternalFile[],
    remove: () => Promise<boolean>): Promise<boolean> {
    let removed = false;
    try {
      removed = await remove();
      if (removed) for (const file of files) this.mangaBudgetFileRemoved(file.path);
      return removed;
    } finally {
      if (!removed) this.invalidateMangaBudgetInventory();
    }
  }

  private async mangaPolicyStep<T>(
    batched: boolean,
    operation: () => Promise<T>): Promise<T> {
    return batched ? this.mangaPolicyLane.enqueue(operation) : operation();
  }

  private async mangaMaintenanceHasCapacity(): Promise<boolean> {
    const { buckets, capacity } = await this.readMangaBudget();
    return buckets.ordinaryBytes + this.mangaOrdinaryReservedBytes <= capacity.cacheBudgetBytes &&
      capacity.freeBytes >= capacity.systemReserveBytes + this.mangaReservedBytes;
  }

  private async evictMangaCandidates(
    reason: MangaStorageReason,
    scope?: MangaStorageScope,
    enough?: () => Promise<boolean>,
    batched: boolean = false,
  ): Promise<void> {
    const authority = this.mangaAuthority;
    if (authority === undefined || this.closed) return;
    const hasCapacity = enough ?? (reason === 'capacity' ?
      (): Promise<boolean> => this.mangaMaintenanceHasCapacity() : undefined);
    const epoch = this.mangaStorageEpoch;
    const expiry: MangaExpiryGuard | undefined = reason === 'expiry' ? {
      nowSeconds: Math.floor(Date.now() / 1000),
      ttlSeconds: this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS,
    } : undefined;
    const current = (): boolean => !this.closed && this.mangaAuthority === authority && epoch === this.mangaStorageEpoch &&
      this.mangaRestoreRequests === 0 && !this.mangaRestoreBlocked &&
      (expiry === undefined || expiry.ttlSeconds === (this.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS));
    const localAtRead = new Map(this.mangaEvicting);
    const pending = await authority.pending();
    const active = new Set(pending.map(grant => mangaChapterKey(grant)));
    await this.mangaPolicyStep(batched, async (): Promise<void> => {
      if (!current()) return;
      for (const [key, grant] of localAtRead) {
        if (!active.has(key) && this.mangaEvicting.get(key) === grant) this.mangaEvicting.delete(key);
      }
    });
    if (!current()) return;
    for (const grant of pending) {
      if (!current()) return;
      if (scope !== undefined && (grant.sourceId !== scope.sourceId || grant.bookId !== scope.bookId)) continue;
      await this.mangaPolicyStep(batched, async (): Promise<void> => {
        if (!current() || this.bookMutationTails.has(bookMutationKey(grant.sourceId, grant.bookId))) return;
        if (batched && !(await authority.pending()).some(latest => latest.grantToken === grant.grantToken &&
          mangaChapterKey(latest) === mangaChapterKey(grant))) return;
        await this.removeMangaGrant(grant, current);
      });
      if (batched) await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
    }
    await this.reclaimUnownedAndMissingMangaFiles(current, scope);
    if (hasCapacity !== undefined && await hasCapacity()) return;
    const candidates = await authority.candidates(reason, scope, expiry);
    const classSnapshot = new Map(candidates.map((candidate, index) => [mangaChapterKey(candidate), index]));
    const policySnapshot = candidates.length > 0 && reason === 'expiry' && authority.policyBatch !== undefined ?
      await fetchAuthorityPolicyBatch(authority, candidates) : undefined;
    if (policySnapshot !== undefined && policySnapshot.length !== candidates.length) throw new Error('MANGA_CACHE_POLICY_BATCH_INVALID');
    const classes = candidates.length === 0 ? [] : policySnapshot?.map(policy => policy.status) ??
      (authority.classifyBatch === undefined ? undefined : await fetchAuthorityClassBatch(authority, candidates));
    if (classes !== undefined && classes.length !== candidates.length) throw new Error('MANGA_CACHE_CLASSIFY_BATCH_INVALID');
    for (const candidate of candidates) {
      if (!current()) return;
      await this.mangaPolicyStep(batched, async (): Promise<void> => {
        const key = mangaChapterKey(candidate);
        if (!current() || this.mangaBusy.has(key) || this.mangaEvicting.has(key)) return;
        if (this.bookMutationTails.has(bookMutationKey(candidate.sourceId, candidate.bookId))) return;
        const index = classSnapshot?.get(key);
        const classification = classes === undefined || index === undefined ? await authority.classify(candidate) : classes[index];
        if (classification !== 'cache') return;
        if (expiry !== undefined && (policySnapshot !== undefined || authority.policy !== undefined)) {
          const policy = policySnapshot === undefined || index === undefined ? await authority.policy!(candidate) : policySnapshot[index];
          if (policy.status !== 'cache' || policy.inUse !== false || (policy.lastReadAt !== null &&
            (!Number.isSafeInteger(policy.lastReadAt) || policy.lastReadAt < 0 ||
              policy.lastReadAt >= expiry.nowSeconds - expiry.ttlSeconds))) return;
        }
        if (!current() || this.mangaBusy.has(key)) return;
        this.mangaClaiming.add(key);
        let grant: MangaStorageGrant | undefined;
        try { grant = await authority.claim(candidate, expiry); }
        finally { this.mangaClaiming.delete(key); }
        if (grant === undefined) return;
        if (mangaChapterKey(grant) !== key || grant.grantToken.trim().length === 0) throw new Error('invalid manga eviction grant');
        this.mangaEvicting.set(key, grant);
        await this.removeMangaGrant(grant, current);
      });
      if (hasCapacity !== undefined && await hasCapacity()) return;
      if (batched) await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
    }
    if (!current()) return;
    await this.trimMangaDownloadDerived(reason, scope, hasCapacity, batched);
  }

  private mangaDerivedPolicyEligible(
    configuredCleanupTtlSeconds: number | undefined,
    policy: MangaStoragePolicy,
    reason: MangaStorageReason,
  ): boolean {
    if ((reason === 'clear' ? (policy.status !== 'cache' && policy.status !== 'download') : policy.status !== 'download') ||
      policy.inUse !== false) return false;
    if (policy.lastReadAt !== null && (!Number.isSafeInteger(policy.lastReadAt) || policy.lastReadAt < 0)) return false;
    return reason !== 'expiry' || policy.lastReadAt === null ||
      policy.lastReadAt < Math.floor(Date.now() / 1000) -
      (configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS);
  }

  private async mangaCleanablePhysicalKeys(files: MangaInventoryFile[]): Promise<Set<string>> {
    const authority = this.mangaAuthority;
    if (authority?.policy === undefined || files.length === 0) return new Set<string>();
    const ordinaryCandidates = new Set((await authority.candidates('clear')).map(chapter => mangaChapterKey(chapter)));
    const chapters = new Map<string, MangaStorageChapter>();
    for (const file of files) if (file.external) for (const owner of file.owners) {
      chapters.set(mangaChapterKey(owner), owner);
    }
    const chapterValues = Array.from(chapters.values());
    let values: MangaStoragePolicy[];
    if (authority.policyBatch !== undefined) {
      values = await fetchAuthorityPolicyBatch(authority, chapterValues) ?? [];
    } else {
      values = new Array<MangaStoragePolicy>(chapterValues.length);
      const batchSize = 32;
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < chapterValues.length) {
          const start = next; next = Math.min(chapterValues.length, next + batchSize);
          const batch = chapterValues.slice(start, next);
          const result = await Promise.all(batch.map(chapter => authority.policy!(chapter)));
          result.forEach((value, offset): void => { values[start + offset] = value; });
        }
      };
      await Promise.all([worker(), worker()]);
    }
    if (values.length !== chapters.size) throw new Error('MANGA_CACHE_POLICY_BATCH_INVALID');
    const eligible = new Set<string>();
    Array.from(chapters.keys()).forEach((key, index): void => {
      const policy = values[index];
      if (this.mangaDerivedPolicyEligible(this.configuredCleanupTtlSeconds, policy, 'clear')) eligible.add(key);
    });
    const physical = new Set<string>();
    const isEligible = (file: MangaInventoryFile): boolean => {
      if (file.live || this.isActiveWriteOrStagingPath(file.path) || file.owners.length === 0) return false;
      const ownersEligible = file.external ?
        file.owners.every(owner => eligible.has(mangaChapterKey(owner))) :
        file.owners.every(owner => ordinaryCandidates.has(mangaChapterKey(owner)));
      if (!ownersEligible) return false;
      return !file.owners.some(owner => {
        const key = mangaChapterKey(owner);
        return this.mangaBusy.has(key) || this.mangaEvicting.has(key) || this.mangaClaiming.has(key) ||
          this.bookMutationTails.has(bookMutationKey(owner.sourceId, owner.bookId));
      });
    };
    const eligibleByPhysicalKey = new Map<string, boolean>();
    for (const file of files) {
      eligibleByPhysicalKey.set(file.physicalKey, eligibleByPhysicalKey.get(file.physicalKey) !== false && isEligible(file));
    }
    for (const [key, ok] of eligibleByPhysicalKey) if (ok) physical.add(key);
    return physical;
  }

  private async trimMangaDownloadDerived(
    reason: MangaStorageReason,
    scope?: MangaStorageScope,
    enough?: () => Promise<boolean>,
    batched: boolean = false,
  ): Promise<void> {
    const authority = this.mangaAuthority;
    const external = this.mangaExternal;
    if (authority?.policy === undefined || external?.removeDerived === undefined || this.closed) return;
    const epoch = this.mangaStorageEpoch;
    if (enough !== undefined && await enough()) return;
    const candidates = new Map<string, MangaStorageChapter>();
    for (const file of await this.mangaInventory()) if (file.external) for (const owner of file.owners) {
      if (scope === undefined || (owner.sourceId === scope.sourceId && owner.bookId === scope.bookId)) {
        candidates.set(mangaChapterKey(owner), owner);
      }
    }
    for (const chapter of candidates.values()) {
      await this.mangaPolicyStep(batched, async (): Promise<void> => {
        const key = mangaChapterKey(chapter);
        const bookKey = bookMutationKey(chapter.sourceId, chapter.bookId);
        if (this.mangaBusy.has(key) || this.mangaEvicting.has(key) || this.mangaClaiming.has(key) || this.bookMutationTails.has(bookKey)) return;
        const current = async (): Promise<boolean> => {
          if (this.closed || epoch !== this.mangaStorageEpoch || this.mangaRestoreRequests > 0 || this.mangaRestoreBlocked ||
            this.mangaBusy.has(key) || this.mangaEvicting.has(key)) return false;
          const policy = await authority.policy!(chapter);
          return !this.closed && epoch === this.mangaStorageEpoch && this.mangaRestoreRequests === 0 && !this.mangaRestoreBlocked &&
            !this.mangaBusy.has(key) && !this.mangaEvicting.has(key) &&
            this.mangaDerivedPolicyEligible(this.configuredCleanupTtlSeconds, policy, reason);
        };
        this.mangaClaiming.add(key);
        try {
          if (!(await current())) return;
          await this.enqueueBookMutation(bookKey, async (): Promise<void> => {
            if (!(await current())) return;
            const selected = mangaDerivedDeletionFilesForChapter(chapter, await this.mangaInventory(),
              (path: string): boolean => this.isActiveWriteOrStagingPath(path));
            if (selected === undefined || !(await current())) return;
            this.inFlightWriteRevision += 1;
            await this.removeMangaInventoryFiles(selected, (): Promise<boolean> => external.removeDerived!(chapter, selected, current));
          });
        } catch (_) {
          // Retry in next maintenance pass on partial display removal failure.
        } finally { this.mangaClaiming.delete(key); }
      });
      if (enough !== undefined && await enough()) return;
      if (batched) await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
    }
  }

  private mangaDeletionFiles(
    chapter: MangaStorageChapter,
    files: MangaInventoryFile[],
  ): MangaInventoryFile[] | undefined {
    const key = mangaChapterKey(chapter);
    const matching = files.filter(file => file.owners.some(owner => mangaChapterKey(owner) === key));
    const unsafe = new Set(files.filter(alias => alias.live || alias.owners.length === 0 ||
      alias.owners.some(owner => mangaChapterKey(owner) !== key)).map(alias => alias.physicalKey));
    for (const file of matching) {
      if (file.live || file.owners.some(owner => mangaChapterKey(owner) !== key) || this.isActiveWriteOrStagingPath(file.path)) return undefined;
      if (unsafe.has(file.physicalKey)) return undefined;
    }
    return matching;
  }

  private async removeMangaGrant(
    grant: MangaStorageGrant,
    isCurrent?: () => boolean): Promise<boolean> {
    const key = mangaChapterKey(grant);
    this.mangaEvicting.set(key, grant);
    const authority = this.mangaAuthority;
    if (authority === undefined) return false;
    let removed = false;
    try {
      if (this.mangaBusy.has(key) || isCurrent?.() === false) return false;
      await this.enqueueBookMutation(bookMutationKey(grant.sourceId, grant.bookId), async (): Promise<void> => {
        if (this.mangaBusy.has(key) || isCurrent?.() === false) return;
        const files = await this.mangaInventory();
        const matching = this.mangaDeletionFiles(grant, files);
        if (matching === undefined || isCurrent?.() === false) return;
        const external = matching.filter(file => file.external);
        if (external.length > 0) {
          this.inFlightWriteRevision += 1;
          const storage = this.mangaExternal;
          if (storage === undefined ||
            !(await this.removeMangaInventoryFiles(external, (): Promise<boolean> => storage.remove(grant, external)))) return;
        }
        for (const file of matching) if (!file.external && !file.path.endsWith('/manga-identity.json')) {
          this.verifiedDigests.remove(file.path); await this.unlinkIfPresent(file.path);
        }
        for (const file of matching) if (!file.external && file.path.endsWith('/manga-identity.json')) {
          await this.unlinkIfPresent(file.path);
        }
        removed = true;
      });
    } catch (_) { removed = false; }
    finally {
      await authority.complete(grant, removed);
      if (removed) this.mangaEvicting.delete(key);
    }
    return removed;
  }

  private async unlinkReclaimedBatch(
    files: MangaInventoryFile[],
    current: () => boolean,
    canUnlink: (file: MangaInventoryFile) => Promise<boolean>): Promise<void> {
    for (const file of files) {
      if (!current()) return;
      if (!file.path.endsWith('/manga-identity.json') && await canUnlink(file)) {
        this.verifiedDigests.remove(file.path);
        await this.unlinkIfPresent(file.path);
        this.mangaBudgetFileRemoved(file.path);
      }
    }
    for (const file of files) {
      if (!current()) return;
      if (file.path.endsWith('/manga-identity.json') && await canUnlink(file)) {
        await this.unlinkIfPresent(file.path);
        this.mangaBudgetFileRemoved(file.path);
      }
    }
  }

  private async reclaimUnownedAndMissingMangaFiles(
    current: () => boolean,
    scope?: MangaStorageScope,
  ): Promise<void> {
    if (!current()) return;
    if (scope === undefined) {
      try {
        await this.mangaExternal?.clearOrphans?.(current);
      } catch (_) {
        // External orphan reclamation is best-effort; proceed with local inventory checks.
      }
    }
    if (!current()) return;
    const authority = this.mangaAuthority;
    if (authority === undefined) return;
    const files = await this.mangaInventoryForBudget();
    if (!current()) return;
    const owners = new Map<string, MangaStorageChapter>();
    for (const file of files) {
      if (file.external || file.identityCorrupt === true || file.owners.length === 0) continue;
      for (const owner of file.owners) {
        owners.set(mangaChapterKey(owner), owner);
      }
    }
    const uniqueOwners = Array.from(owners.values());
    const classes = new Map<string, string>();
    if (uniqueOwners.length > 0) {
      if (authority.classifyBatch !== undefined) {
        const resolved = await fetchAuthorityClassBatch(authority, uniqueOwners);
        if (resolved.length !== uniqueOwners.length) return;
        for (let i = 0; i < uniqueOwners.length; i++) {
          classes.set(mangaChapterKey(uniqueOwners[i]), resolved[i]);
        }
      } else {
        for (const owner of uniqueOwners) {
          if (!current()) return;
          classes.set(mangaChapterKey(owner), await authority.classify(owner));
        }
      }
    }
    const unownedReclaimable: MangaInventoryFile[] = [];
    const ownedByBook = new Map<string, MangaInventoryFile[]>();
    for (const file of files) {
      if (!current()) return;
      if (file.external || file.live || file.identityCorrupt === true || this.isActiveWriteOrStagingPath(file.path)) continue;
      if (file.path.endsWith('/storage-policy.json') || file.path.includes('/.clear/')) continue;
      if (file.owners.length === 0) {
        if (scope === undefined && file.path.includes('/.manga/')) unownedReclaimable.push(file);
        continue;
      }
      if (scope !== undefined && !file.owners.some(o => o.sourceId === scope.sourceId && o.bookId === scope.bookId)) {
        continue;
      }
      const allMissingAndIdle = file.owners.every(o => {
        const key = mangaChapterKey(o);
        return classes.get(key) === 'missing' &&
          !this.mangaBusy.has(key) &&
          !this.bookMutationTails.has(bookMutationKey(o.sourceId, o.bookId));
      });
      if (allMissingAndIdle) {
        const first = file.owners[0];
        const bookKey = bookMutationKey(first.sourceId, first.bookId);
        const group = ownedByBook.get(bookKey) ?? [];
        group.push(file);
        ownedByBook.set(bookKey, group);
      }
    }
    if ((unownedReclaimable.length === 0 && ownedByBook.size === 0) || !current()) return;
    if (unownedReclaimable.length > 0) {
      await this.unlinkReclaimedBatch(unownedReclaimable, current,
        async (file: MangaInventoryFile): Promise<boolean> => !this.isActiveWriteOrStagingPath(file.path));
    }
    for (const [bookKey, group] of ownedByBook.entries()) {
      if (!current()) return;
      await this.enqueueBookMutation(bookKey, async (): Promise<void> => {
        if (!current()) return;
        const freshClasses = new Map<string, string>();
        const canUnlink = async (file: MangaInventoryFile): Promise<boolean> => {
          if (!current() || this.isActiveWriteOrStagingPath(file.path)) return false;
          for (const owner of file.owners) {
            const key = mangaChapterKey(owner);
            if (this.mangaBusy.has(key)) return false;
            let status = freshClasses.get(key);
            if (status === undefined) {
              status = await authority.classify(owner);
              freshClasses.set(key, status);
            }
            if (status !== 'missing') return false;
          }
          return true;
        };
        await this.unlinkReclaimedBatch(group, current, canUnlink);
      });
    }
    this.invalidateMangaBudgetInventory();
  }

}
