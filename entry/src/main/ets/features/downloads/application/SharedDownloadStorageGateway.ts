import { ReaderCoreRequestError, isReaderCoreTransactionPendingError, type JsonObject } from '@reader/core-harmony';
import fileIo from '@ohos.file.fs';
import type { BusinessError } from '@ohos.base';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { matchesLibraryActivation, readLibraryActivationState } from '../../../common/ReaderRuntimeOwnerPort';
import { quarantineCorruptSnapshotFile, replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { diagnosticCodeOf, errorMessageOf } from '../../../common/ErrorMessage';
import type { ReaderOperationRuntimePort } from '../../../common/ReaderRuntimeOwnerPort';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { projectTextOwner } from '../../../platform/reading-resources/ReadingImageDiskCache';
import type {
  ReadingImageDiskCache, ReadingImageStorageSnapshot, ReadingImageStorageFacts, ReadingTextStorageChapter,
  ReadingImageCleanupFile, ReadingInventoryFile, ReadingStorageLimits, SharedDownloadStoragePolicy,
} from '../../../platform/reading-resources/ReadingImageDiskCache';

export interface SharedDownloadStorageBindings {
  retainedChapters: ReadingTextStorageChapter[];
  protectedChapters: ReadingTextStorageChapter[];
}
export interface SharedDownloadStorageProtectionPort {
  readDownloadStorageBindings(): Promise<SharedDownloadStorageBindings>;
  captureDownloadStorageValidity?(): () => boolean;
  protectsDownloadStorageChapter?(chapter: ReadingTextStorageChapter): boolean;
}
export interface SharedDownloadStorageRuntime extends ReaderOperationRuntimePort {
  supportsCoreCapability?(capability: string): boolean;
}
export interface DownloadStorageSummary {
  totalBytes?: number;
  retainedBytes?: number;
  automaticBytes?: number;
  cleanableBytes?: number;
  availableBytes?: number;
}
export interface SharedDownloadCleanupResult extends DownloadStorageSummary {
  removedContentBytes: number;
  deletedBytes: number;
  deletedFiles: number;
  cleanupError?: string;
}
export interface SharedDownloadStoragePolicyResult extends SharedDownloadStoragePolicy {
  maintenanceMessage?: string;
  readbackError?: string;
}
export interface SettingsTextCleanupJournal {
  version: 2;
  scope: 'text';
  phase: 'pending' | 'core_confirmed' | 'host_completed' | 'confirmed';
  operationId?: string;
  sequence?: number;
  lastSequence?: number;
  priorRemovedContentBytes?: number;
  priorBeforeTextFiles?: ReadingImageCleanupFile[];
  priorRemovedChapters?: ReadingTextStorageChapter[];
  priorHostFailed?: boolean;
  result?: SharedDownloadCleanupResult;
  removedContentBytes?: number;
  beforeTextFiles?: ReadingImageCleanupFile[];
  pendingHostChapters?: ReadingTextStorageChapter[];
  pendingHostFiles?: JsonObject[];
  hasMore?: boolean;
  heldChapters?: ReadingTextStorageChapter[];
  cleanupError?: string;
}
interface CleanupCursor { version: 1; lastSequence: number; activeOperationId?: string; }
interface UnifiedJournalActivation { libraryId: string; writerInstanceId: string; }
interface UnifiedJournalCursorUpdate { lastSequence?: number; activeOperationId?: string | null; }
interface UnifiedCleanupJournal {
  version: 1;
  libraryId?: string;
  writerInstanceId?: string;
  lastSequence: number;
  activeOperationId?: string;
  settings?: SettingsTextCleanupJournal;
}
interface SettingsTextCleanupResumeState {
  accumulated: ReadingImageCleanupFile[];
  held: ReadingTextStorageChapter[];
  removed: number;
  hostFailed: boolean;
  partial: boolean;
  sequence: number;
  unsettledOperationId?: string;
  unsettledSequence?: number;
  failedHostChapters?: ReadingTextStorageChapter[];
  unsettledPendingHostFiles?: JsonObject[];
}
type Cleanup = 'clear' | 'capacity' | 'expiry';
interface ImageChapter extends ReadingTextStorageChapter { contentBytes: number; cachedAtSeconds: number; fileTokens?: string[]; }
interface ReclaimableImages { bytes: number; textChapters: Set<string>; }
interface HostImages {
  chapters: ImageChapter[];
  protectedChapters: ReadingTextStorageChapter[];
  bookBytes: Map<string, number>;
  totalBytes: number;
  retainedBytes: number;
  automaticTextBytes: number;
  cleanable: ReclaimableImages[];
  unattributed: boolean;
  classificationKnown: boolean;
}
interface StorageView {
  inventory: ReadingImageStorageSnapshot;
  images: HostImages;
  availableBytes: number;
  bindings: SharedDownloadStorageBindings;
  current: () => boolean;
}
export interface PendingDownloadQueueEntry {
  readonly sourceId: string;
  readonly bookId: string;
  readonly addedAt: number;
  readonly contentKind?: 'text' | 'manga' | 'audio';
  readonly catalogVersion?: string;
  readonly title: string;
  readonly author?: string;
  readonly remainingIndexes: number[];
}
interface PendingDownloadQueueFile {
  version: 1;
  libraryId?: string;
  writerInstanceId?: string;
  entries: PendingDownloadQueueEntry[];
}
interface StoredLimits { version: number; limitMb?: number; cleanupAfterDays: number; }

const MIB = 1024 * 1024;
const PREFETCH_HEADROOM = 32 * 1024 * 1024;
const CLEANUP_PARTIAL = 'TEXT_CACHE_CLEANUP_PARTIAL';
export const ROUTINE_STORAGE_MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export class SharedDownloadStorageGateway {
  private tail: Promise<void> = Promise.resolve();
  private blockingTail: Promise<void> = Promise.resolve();
  private writing: number = 0;
  private revision: number = 0;
  private maintenanceAt: number = 0;
  private mangaExpiryAt: number = 0;
  private legacy?: Promise<ReadingTextStorageChapter[]>;
  private measured?: Promise<DownloadStorageSummary>;
  private images?: StorageView;
  private limits?: Promise<StoredLimits>;
  private acknowledged?: SettingsTextCleanupJournal;
  private pendingQueueTail: Promise<void> = Promise.resolve();
  private pendingQueueRevision: number = 0;

  private readonly runtime: SharedDownloadStorageRuntime;
  private readonly disk: ReadingImageDiskCache;
  private readonly protection: SharedDownloadStorageProtectionPort;

  constructor(runtime: SharedDownloadStorageRuntime, disk: ReadingImageDiskCache,
    protection: SharedDownloadStorageProtectionPort = runtime as unknown as SharedDownloadStorageProtectionPort) {
    this.runtime = runtime;
    this.disk = disk;
    this.protection = protection;
    this.disk.setStorageLimits(async (): Promise<ReadingStorageLimits> => {
      const settings = await this.readLimits();
      return { capacityBytes: settings.limitMb === undefined ? undefined : settings.limitMb * MIB, expiryDays: settings.cleanupAfterDays };
    });
    registerLibraryActivationCacheReset((): void => {
      this.legacy = undefined;
      this.measured = undefined;
      this.images = undefined;
      this.limits = undefined;
      this.acknowledged = undefined;
      this.maintenanceAt = 0;
      this.mangaExpiryAt = 0;
      this.revision += 1;
      this.pendingQueueRevision += 1;
    }, runtime);
  }

  async readPolicy(): Promise<SharedDownloadStoragePolicy> {
    const capacity = await this.disk.mangaStorageCapacity();
    return { capacityBytes: capacity.cacheBudgetBytes, expiryDays: (await this.readLimits()).cleanupAfterDays };
  }
  private readLimits(): Promise<StoredLimits> {
    this.limits ??= (async (): Promise<StoredLimits> => {
      const context = this.runtime.getUIAbilityContext?.();
      if (context === undefined) return { version: 1, cleanupAfterDays: 7 };
      const row = await this.readJson<StoredLimits>(this.policyPath(), true);
      if (row?.version === 1 && Number.isSafeInteger(row.cleanupAfterDays) && row.cleanupAfterDays >= 1 && row.cleanupAfterDays <= 365 &&
        (row.limitMb === undefined || (Number.isSafeInteger(row.limitMb) && row.limitMb >= 128 && row.limitMb <= 10240))) return row;
      return { version: 1, cleanupAfterDays: 7 };
    })();
    const pending = this.limits;
    void pending.catch((): void => { if (this.limits === pending) this.limits = undefined; });
    return pending;
  }

  private privatePath(name: string): string {
    const context = this.runtime.getUIAbilityContext?.();
    if (context === undefined) throw new Error('DOWNLOAD_STORAGE_PERSISTENCE_UNAVAILABLE');
    return `${readerHostFilesDirectory(context.filesDir)}/${name}`;
  }
  private policyPath(): string { return this.privatePath('reader-offline/storage-policy.json'); }
  private pendingQueuePath(): string { return this.privatePath('reader-offline/pending-download-queue-v1.json'); }
  private hasWritableFilesDir(): boolean {
    const dir = this.runtime.getUIAbilityContext?.()?.filesDir;
    return typeof dir === 'string' && dir.trim().length > 0;
  }
  private normalizePendingQueueEntry(raw: unknown): PendingDownloadQueueEntry | undefined {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const item = raw as Record<string, unknown>;
    const sourceId = item['sourceId'];
    const bookId = item['bookId'];
    const addedAt = item['addedAt'];
    const title = item['title'];
    const author = item['author'];
    const contentKind = item['contentKind'];
    const catalogVersion = item['catalogVersion'];
    const rawIndexes = item['remainingIndexes'];
    if (typeof sourceId !== 'string' || sourceId.length === 0 || typeof bookId !== 'string' || bookId.length === 0 ||
      typeof addedAt !== 'number' || !Number.isSafeInteger(addedAt) || typeof title !== 'string' ||
      !Array.isArray(rawIndexes)) return undefined;
    const remainingIndexes = Array.from(new Set(
      rawIndexes.filter((value: unknown): value is number =>
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0),
    )).sort((left: number, right: number): number => left - right);
    if (remainingIndexes.length === 0 || remainingIndexes.length > 100000) return undefined;
    const normalizedKind = contentKind === 'text' || contentKind === 'manga' || contentKind === 'audio'
      ? contentKind : undefined;
    return {
      sourceId,
      bookId,
      addedAt,
      contentKind: normalizedKind,
      catalogVersion: typeof catalogVersion === 'string' && catalogVersion.length > 0 ? catalogVersion : undefined,
      title,
      author: typeof author === 'string' ? author : undefined,
      remainingIndexes,
    };
  }
  private async readPendingQueueFile(): Promise<PendingDownloadQueueFile | undefined> {
    const path = this.pendingQueuePath();
    const dir = path.slice(0, path.lastIndexOf('/'));
    if (this.runtime.readLibraryBackupIdentity !== undefined) {
      const state = await readLibraryActivationState(this.runtime);
      if (state.status !== 'ok' || state.identity === undefined) {
        return undefined;
      }
      let parsed: PendingDownloadQueueFile | undefined;
      try { parsed = await this.readJson<PendingDownloadQueueFile>(path, false); }
      catch (error) {
        if (!(error instanceof SyntaxError)) {
          console.warn(`Pending download queue read unavailable: ${diagnosticCodeOf(errorMessageOf(error))}`);
          return undefined;
        }
        await quarantineCorruptSnapshotFile(path, dir, 'corrupt-pending-queue').catch((qError: unknown): void => {
          console.warn(`Pending download queue quarantine unavailable: ${diagnosticCodeOf(errorMessageOf(qError))}`);
        });
        return { version: 1, libraryId: state.identity.libraryId, writerInstanceId: state.identity.writerInstanceId, entries: [] };
      }
      if (parsed !== undefined && matchesLibraryActivation(parsed, state) !== 'match') {
        return { version: 1, libraryId: state.identity.libraryId, writerInstanceId: state.identity.writerInstanceId, entries: [] };
      }
      const entries = parsed?.version === 1 && Array.isArray(parsed.entries)
        ? parsed.entries.map(row => this.normalizePendingQueueEntry(row)).filter((row): row is PendingDownloadQueueEntry => row !== undefined)
        : [];
      return { version: 1, libraryId: state.identity.libraryId, writerInstanceId: state.identity.writerInstanceId, entries };
    }
    const parsed = await this.readJson<PendingDownloadQueueFile>(path, true);
    const entries = parsed?.version === 1 && Array.isArray(parsed.entries)
      ? parsed.entries.map(row => this.normalizePendingQueueEntry(row)).filter((row): row is PendingDownloadQueueEntry => row !== undefined)
      : [];
    return { version: 1, entries };
  }
  private runPendingQueueTask<T>(task: () => Promise<T>): Promise<T> {
    const work = this.pendingQueueTail.then(task);
    const settle = (): void => {};
    this.pendingQueueTail = work.then(settle, settle);
    return work;
  }
  loadPendingQueueEntry(book: { sourceId: string; bookId: string; addedAt: number; contentKind?: 'text' | 'manga' | 'audio' }):
    Promise<PendingDownloadQueueEntry | undefined> {
    if (!this.hasWritableFilesDir()) return Promise.resolve(undefined);
    const revision = this.pendingQueueRevision;
    return this.runPendingQueueTask(async (): Promise<PendingDownloadQueueEntry | undefined> => {
      if (revision !== this.pendingQueueRevision || !this.hasWritableFilesDir()) return undefined;
      const file = await this.readPendingQueueFile();
      if (file === undefined) return undefined;
      return file.entries.find(entry => entry.sourceId === book.sourceId && entry.bookId === book.bookId &&
        entry.addedAt === book.addedAt &&
        (entry.contentKind === undefined || book.contentKind === undefined || entry.contentKind === book.contentKind));
    });
  }
  savePendingQueueEntry(entry: PendingDownloadQueueEntry): Promise<void> {
    if (!this.hasWritableFilesDir()) return Promise.resolve();
    const normalized = this.normalizePendingQueueEntry(entry);
    if (normalized === undefined) return this.removePendingQueueEntry(entry.sourceId, entry.bookId);
    const revision = this.pendingQueueRevision;
    return this.runPendingQueueTask(async (): Promise<void> => {
      if (revision !== this.pendingQueueRevision || !this.hasWritableFilesDir()) return;
      const file = await this.readPendingQueueFile();
      if (file === undefined) return;
      const nextEntries = file.entries.filter(row => row.sourceId !== normalized.sourceId || row.bookId !== normalized.bookId);
      nextEntries.push(normalized);
      await this.writeJson(this.pendingQueuePath(), {
        version: 1,
        libraryId: file.libraryId,
        writerInstanceId: file.writerInstanceId,
        entries: nextEntries,
      });
    });
  }
  removePendingQueueEntry(sourceId: string, bookId: string): Promise<void> {
    if (!this.hasWritableFilesDir()) return Promise.resolve();
    const revision = this.pendingQueueRevision;
    return this.runPendingQueueTask(async (): Promise<void> => {
      if (revision !== this.pendingQueueRevision || !this.hasWritableFilesDir()) return;
      const file = await this.readPendingQueueFile();
      if (file === undefined) return;
      const nextEntries = file.entries.filter(row => row.sourceId !== sourceId || row.bookId !== bookId);
      if (nextEntries.length === file.entries.length) return;
      await this.writeJson(this.pendingQueuePath(), {
        version: 1,
        libraryId: file.libraryId,
        writerInstanceId: file.writerInstanceId,
        entries: nextEntries,
      });
    });
  }
  private async readJson<T>(path: string, damagedAsEmpty: boolean = false): Promise<T | undefined> {
    let content: string;
    try {
      if (damagedAsEmpty && (await fileIo.stat(path)).size > 65536) return undefined;
      content = await fileIo.readText(path);
    } catch (error) {
      if ((error as BusinessError).code === 13900002) return undefined;
      throw error;
    }
    try { return (JSON.parse(content) as T | null) ?? undefined; }
    catch (error) { if (damagedAsEmpty) return undefined; throw error; }
  }
  private async writeJson(path: string, value: object | null): Promise<void> {
    const parent = path.slice(0, path.lastIndexOf('/'));
    if (parent.length > 0 && !(await fileIo.access(parent))) {
      await fileIo.mkdir(parent, true);
    }
    await replaceReaderAtomicSnapshot(path, parent, JSON.stringify(value));
  }
  hasActiveMutation(): boolean { return this.writing > 0; }
  waitForActiveMutation(): Promise<void> { return this.blockingTail; }

  async canPrefetchTextChapter(current: () => boolean): Promise<boolean> {
    if (!current() || this.hasActiveMutation()) return false;
    const revision = this.revision;
    try {
      const owned = this.protection.captureDownloadStorageValidity?.();
      const capacity = await this.disk.mangaStorageCapacity();
      const required = capacity.systemReserveBytes + PREFETCH_HEADROOM;
      if (capacity.freeBytes < required || capacity.cacheBudgetBytes < PREFETCH_HEADROOM || !current()) return false;
      const usage = await this.summary();
      return current() && revision === this.revision && owned?.() !== false && this.images !== undefined &&
        this.disk.isReadingStorageInventoryCurrent(this.images.inventory) &&
        this.bytes(usage.automaticBytes) <= capacity.cacheBudgetBytes - PREFETCH_HEADROOM &&
        this.bytes(usage.availableBytes) >= required;
    } catch (_) { return false; }
  }

  bookImageBytes(sourceId: string, bookId: string): number | undefined {
    const images = this.images;
    if (images === undefined || !this.disk.isReadingStorageInventoryCurrent(images.inventory)) return undefined;
    const books = images.images.bookBytes;
    return books.get(JSON.stringify([sourceId, bookId])) ?? (images.images.unattributed ? undefined : 0);
  }

  async restoreLegacyProtection(): Promise<void> { await this.completedQueue(); }

  async completedBooks(): Promise<ReadingTextStorageChapter[]> {
    const books = new Map<string, ReadingTextStorageChapter>();
    for (const chapter of await this.completedQueue()) books.set(JSON.stringify([chapter.sourceId, chapter.bookId]), chapter);
    return Array.from(books.values());
  }

  confirmExplicitDeletion(sourceId: string, bookId: string, chapterIndexes?: number[]): Promise<void> {
    return this.serial(async (): Promise<void> => {
      const chapters = await this.completedQueue();
      const target = chapterIndexes === undefined ? undefined : new Set(chapterIndexes);
      this.legacy = Promise.resolve(chapters.filter(chapter => chapter.sourceId !== sourceId || chapter.bookId !== bookId ||
        (target !== undefined && !target.has(chapter.chapterIndex))));
      this.revision += 1;
    });
  }

  private completedQueue(): Promise<ReadingTextStorageChapter[]> {
    if (this.legacy !== undefined) return this.legacy;
    const work = async (): Promise<ReadingTextStorageChapter[]> => {
      const all = new Map<string, ReadingTextStorageChapter>();
      let after: ReadingTextStorageChapter | undefined;
      for (;;) {
        const params: JsonObject = {};
        if (after !== undefined) params['completedQueueAfter'] = { sourceId: after.sourceId, bookId: after.bookId, chapterIndex: after.chapterIndex };
        const data = (await this.runtime.request('cache.storage.summary', params, { timeoutMs: 30000 })).data;
        const page = this.chapters(data['completedQueueChapters']);
        if (page.length > 128 || typeof data['completedQueueHasMore'] !== 'boolean') throw new Error('下载保留范围无效');
        for (const chapter of page) {
          const key = this.key(chapter);
          if (all.has(key)) throw new Error('下载保留范围未推进');
          all.set(key, chapter);
        }
        if (all.size > 100000) throw new Error('下载保留范围超限');
        if (data['completedQueueHasMore'] !== true) return Array.from(all.values());
        if (page.length === 0) throw new Error('下载保留范围未推进');
        after = page[page.length - 1];
      }
    };
    const pending = work();
    this.legacy = pending;
    void pending.catch((): void => { if (this.legacy === pending) this.legacy = undefined; });
    return pending;
  }

  summary(): Promise<DownloadStorageSummary> {
    if (this.measured !== undefined) return this.measured;
    const current = this.protection.captureDownloadStorageValidity?.() ?? ((): boolean => true);
    const work = async (): Promise<DownloadStorageSummary> => {
      if (this.supportsCleanupOperation() && !this.hasActiveMutation()) {
        const cursor = await this.readCleanupCursor().catch((): CleanupCursor | undefined => undefined);
        if (cursor?.activeOperationId !== undefined) {
          await this.reconcilePendingCleanupInternal(current, true).catch((): boolean => false);
        }
      }
      const view = await this.storageView(current);
      const data = (await this.runtime.request('cache.storage.summary', this.params(view), { timeoutMs: 30000 })).data;
      this.check(data);
      const { images, availableBytes } = view;
      const cleanable = this.cleanableBytes(view, this.chapters(data['protectedChapters']));
      this.images = view;
      return { totalBytes: this.sum(data['totalBytes'], images.totalBytes), retainedBytes: this.sum(data['retainedBytes'], images.retainedBytes),
        automaticBytes: this.sum(data['automaticBytes'], images.totalBytes - images.retainedBytes),
        cleanableBytes: cleanable === undefined ? undefined : this.sum(data['cleanableBytes'], cleanable), availableBytes };
    };
    const promise = work();
    this.measured = promise;
    const clear = (): void => { if (this.measured === promise) this.measured = undefined; };
    void promise.then(clear, clear);
    return promise;
  }

  /** Reconcile any interrupted tracked cleanup operation recorded in the durable journal. */
  reconcilePendingCleanup(current: () => boolean = (): boolean => true): Promise<boolean> {
    return this.reconcilePendingCleanupInternal(current, false);
  }

  private reconcilePendingCleanupInternal(current: () => boolean, preserveSummary: boolean): Promise<boolean> {
    if (!this.supportsCleanupOperation()) return Promise.resolve(false);
    return this.serial(async (): Promise<boolean> => {
      if (!this.supportsCleanupOperation() || !current()) return false;
      const cursor = await this.readCleanupCursor();
      if (cursor.activeOperationId === undefined || !current()) return false;
      const owned = this.protection.captureDownloadStorageValidity?.();
      const valid = (): boolean => current() && owned?.() !== false;
      const view = await this.storageView(valid);
      const recovered = await this.recoverTrackedCleanup(cursor.activeOperationId, view, valid);
      await this.writeCleanupCursor({
        version: 1,
        lastSequence: Math.max(cursor.lastSequence, recovered.sequence),
        activeOperationId: recovered.settled ? undefined : cursor.activeOperationId,
      });
      return recovered.settled;
    }, preserveSummary);
  }

  configurePolicy(policy: SharedDownloadStoragePolicy): Promise<SharedDownloadStoragePolicyResult> {
    return this.serial(async (): Promise<SharedDownloadStoragePolicyResult> => {
      const capacity = await this.disk.mangaStorageCapacity();
      const limitMb = policy.capacityBytes === capacity.cacheBudgetBytes ? (await this.readLimits()).limitMb : policy.capacityBytes / MIB;
      const maximum = capacity.totalBytes === undefined ? 10240 : Math.min(10240, (capacity.totalBytes - capacity.systemReserveBytes) / MIB);
      if (!Number.isSafeInteger(policy.expiryDays) || policy.expiryDays < 1 || policy.expiryDays > 365 ||
        (limitMb !== undefined && (!Number.isSafeInteger(limitMb) || limitMb < 128 || limitMb > maximum)))
        throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
      const file = this.policyPath(), parent = file.slice(0, file.lastIndexOf('/'));
      if (!await fileIo.access(parent)) await fileIo.mkdir(parent, true);
      const limits: StoredLimits = { version: 1, limitMb, cleanupAfterDays: policy.expiryDays };
      await this.writeJson(file, limits);
      this.limits = Promise.resolve(limits);
      const confirmedCapacityBytes = limitMb !== undefined ? limitMb * MIB : capacity.cacheBudgetBytes;
      let saved: SharedDownloadStoragePolicy;
      let readbackError: string | undefined;
      try {
        saved = await this.readPolicy();
      } catch (error) {
        saved = { capacityBytes: confirmedCapacityBytes, expiryDays: limits.cleanupAfterDays };
        readbackError = error instanceof Error && error.message.length > 0 ? error.message : '策略已保存，存储读取失败';
      }
      try { await this.clean('expiry'); await this.clean('capacity'); }
      catch (_) {
        return {
          capacityBytes: saved.capacityBytes,
          expiryDays: saved.expiryDays,
          maintenanceMessage: readbackError !== undefined ? '设置已保存，存储读取与自动清理暂未完成' : '设置已保存，自动清理暂未完成',
          readbackError,
        };
      }
      return readbackError !== undefined
        ? { capacityBytes: saved.capacityBytes, expiryDays: saved.expiryDays, maintenanceMessage: '设置已保存，存储信息暂未刷新', readbackError }
        : saved;
    });
  }

  maintainAutomaticStorage(): Promise<void> {
    return this.serial(async (): Promise<void> => {
      const now = Date.now();
      if (this.maintenanceAt > 0 && now - this.maintenanceAt < ROUTINE_STORAGE_MAINTENANCE_INTERVAL_MS) return;
      const mangaFresh = this.mangaExpiryAt > 0 && now - this.mangaExpiryAt < ROUTINE_STORAGE_MAINTENANCE_INTERVAL_MS;
      await this.clean('expiry', mangaFresh);
      await this.clean('capacity');
      const finishedAt = Date.now();
      this.maintenanceAt = finishedAt;
      if (!mangaFresh) this.mangaExpiryAt = finishedAt;
    }, false, false);
  }

  /** Unified app-level 24h gate for routine foreground manga expiry sweeps. */
  maintainRoutineMangaExpiry(run: () => Promise<void>): Promise<void> {
    if (this.mangaExpiryAt > 0 && Date.now() - this.mangaExpiryAt < ROUTINE_STORAGE_MAINTENANCE_INTERVAL_MS) {
      return Promise.resolve();
    }
    return this.serial(async (): Promise<void> => {
      if (this.mangaExpiryAt > 0 && Date.now() - this.mangaExpiryAt < ROUTINE_STORAGE_MAINTENANCE_INTERVAL_MS) return;
      await run();
      this.mangaExpiryAt = Date.now();
    }, true, false);
  }

  cleanup(): Promise<SharedDownloadCleanupResult> { return this.serial(() => this.clean('clear')); }

  private async clean(reason: Cleanup, skipMangaExpiry: boolean = false): Promise<SharedDownloadCleanupResult> {
    const before = await this.disk.captureReadingStorageInventory();
    let removed = 0;
    let failure: string | undefined;
    try {
      if (reason === 'clear') await this.disk.clearMangaRebuildableCache();
      else if (!(reason === 'expiry' && skipMangaExpiry)) await this.disk.maintainMangaStorage(reason);
      const policy = await this.readPolicy();
      const tracked = this.supportsCleanupOperation();
      let cursor = tracked ? await this.readCleanupCursor() : { version: 1 as const, lastSequence: 0 };
      if (tracked && cursor.activeOperationId !== undefined) {
        const view = await this.storageView(this.protection.captureDownloadStorageValidity?.());
        const recovered = await this.recoverTrackedCleanup(cursor.activeOperationId, view, view.current);
        removed = this.sum(removed, recovered.removedBytes);
        cursor = { version: 1, lastSequence: Math.max(cursor.lastSequence, recovered.sequence),
          activeOperationId: recovered.settled ? undefined : cursor.activeOperationId };
        await this.writeCleanupCursor(cursor);
        if (!recovered.settled) throw new Error(CLEANUP_PARTIAL);
      }
      let tokenOverflowDeferred = false;
      for (;;) {
        const view = await this.storageView(this.protection.captureDownloadStorageValidity?.());
        let capacity = policy.capacityBytes;
        if (reason === 'capacity') {
          const images = view.images;
          if (!images.classificationKnown || !this.disk.isReadingStorageInventoryCurrent(view.inventory))
            throw new Error('DOWNLOAD_STORAGE_OWNERSHIP_UNAVAILABLE');
          const other = images.totalBytes - images.retainedBytes - images.automaticTextBytes;
          capacity = Math.max(0, capacity - Math.max(0, other));
        }
        let data: JsonObject;
        let activeOp: { operationId: string; sequence: number } | undefined;
        const packed = this.cleanupParams(view, true);
        tokenOverflowDeferred = packed.tokenOverflowDeferred;
        if (tracked) {
          const dispatched = await this.dispatchTrackedCleanup(view, reason, policy.expiryDays, capacity, undefined, cursor.lastSequence,
            undefined, (partialBytes: number): void => { removed = this.sum(removed, partialBytes); }, packed.params);
          data = dispatched.data;
          cursor = { version: 1, lastSequence: dispatched.sequence, activeOperationId: dispatched.operationId };
          removed = this.sum(removed, dispatched.recoveredBytes);
          activeOp = { operationId: dispatched.operationId, sequence: dispatched.sequence };
        } else {
          data = await this.cleanupCore(view, reason, policy.expiryDays, capacity, undefined, undefined, undefined, packed.params);
        }
        removed = this.sum(removed, data['removedContentBytes']);
        const chapters = this.chapters(data['removedChapters']);
        const hold = this.holdSet(view);
        const pendingHostFiles = activeOp !== undefined ? this.hostFiles(chapters, view) : undefined;
        const tokenMap = this.tokenMapFromPendingHostFiles(pendingHostFiles);
        let hostFailed = false;
        for (const chapter of chapters) {
          const allowed = tokenMap !== undefined
            ? (tokenMap.get(this.key(chapter)) ?? new Set<string>())
            : undefined;
          if (!await this.releaseFiles(view.inventory.files, chapter, view.current, hold, allowed)) hostFailed = true;
        }
        if (activeOp !== undefined) {
          if (!hostFailed) {
            await this.settleCoreCleanupOperation(activeOp.operationId, activeOp.sequence, pendingHostFiles ?? []);
            await this.writeCleanupCursor({ version: 1, lastSequence: activeOp.sequence });
          } else {
            await this.writeCleanupCursor({ version: 1, lastSequence: activeOp.sequence, activeOperationId: activeOp.operationId });
          }
        }
        if (hostFailed) throw new Error(CLEANUP_PARTIAL);
        if (typeof data['cleanupError'] === 'string') throw new Error(data['cleanupError'] as string);
        if ((data['hasMore'] !== true && !(tokenOverflowDeferred && chapters.length > 0)) || !view.current()) break;
        if (chapters.length === 0) throw new Error('DOWNLOAD_STORAGE_CLEANUP_NO_PROGRESS');
      }
    } catch (error) {
      if (reason !== 'clear') throw error;
      failure = (error as Error).message;
    }
    return this.receipt(before.files, removed, failure);
  }

  async readSettingsTextCleanup(): Promise<SettingsTextCleanupJournal | undefined> {
    if (this.acknowledged !== undefined) return this.acknowledged;
    const unified = await this.readUnifiedJournal();
    const journal = unified.settings;
    if (journal === undefined) return undefined;
    if (journal.version !== 2 || journal.scope !== 'text' ||
      !['pending', 'core_confirmed', 'host_completed', 'confirmed'].includes(journal.phase))
      throw new Error('TEXT_CACHE_CLEANUP_JOURNAL_INVALID');
    return journal;
  }

  cleanupSettingsText(evidence: ReaderWriteEvidence, current: () => boolean): Promise<SharedDownloadCleanupResult> {
    return this.serial(async (): Promise<SharedDownloadCleanupResult> => {
      const prior = await this.readSettingsTextCleanup();
      if (prior !== undefined && prior.phase !== 'confirmed') throw new Error('TEXT_CACHE_CLEANUP_RECONCILIATION_REQUIRED');
      return this.runSettingsTextCleanup(evidence, current, prior);
    });
  }

  reconcileSettingsTextCleanup(current: () => boolean, continuePending: boolean = false): Promise<SharedDownloadCleanupResult | undefined> {
    return this.serial(async (): Promise<SharedDownloadCleanupResult | undefined> => {
      if (!current()) return undefined;
      let journal = await this.readSettingsTextCleanup();
      if (journal === undefined || !current()) return undefined;
      if (journal.phase === 'confirmed') return journal.result;
      if (journal.phase === 'pending') {
        if (journal.operationId !== undefined && this.supportsCleanupOperation()) {
          const receipt = await this.queryCoreCleanupOperation(journal.operationId, current);
          if (receipt !== undefined) {
            const recovered = await this.applySettingsPendingReceipt(journal, receipt, current, !continuePending);
            if (!continuePending && recovered.needMore && !recovered.hostFailed) {
              await this.writeSettings({
                version: 2,
                scope: 'text',
                phase: 'host_completed',
                removedContentBytes: recovered.removed,
                beforeTextFiles: recovered.accumulated.slice(),
                hasMore: true,
                heldChapters: recovered.held.slice(),
                cleanupError: CLEANUP_PARTIAL,
              }, { activeOperationId: null });
              return this.receipt(recovered.accumulated, recovered.removed, CLEANUP_PARTIAL);
            }
            if (!continuePending || !recovered.needMore) {
              const result = await this.receipt(
                recovered.accumulated,
                recovered.removed,
                recovered.cleanupFailure,
              );
              if (recovered.hostFailed) return result;
              return this.confirmSettings(result, recovered.unsettledOperationId);
            }
            return this.runSettingsTextCleanup(new ReaderWriteEvidence(), current, undefined, {
              accumulated: recovered.accumulated,
              held: recovered.held,
              removed: recovered.removed,
              hostFailed: recovered.hostFailed,
              partial: recovered.partial,
              sequence: recovered.sequence,
              unsettledOperationId: recovered.unsettledOperationId,
              unsettledSequence: recovered.unsettledSequence,
              failedHostChapters: recovered.failedHostChapters,
              unsettledPendingHostFiles: recovered.unsettledPendingHostFiles,
            });
          }
        }
        if (!continuePending) throw new Error('TEXT_CACHE_CLEANUP_UNCONFIRMED');
        return this.resumePendingSettingsTextCleanup(journal, current);
      }
      if (journal === this.acknowledged) { await this.writeSettings(journal); this.acknowledged = undefined; }
      let hostFailed = journal.priorHostFailed === true;
      let unsettledOperationId = hostFailed ? journal.operationId : undefined;
      if (journal.phase === 'core_confirmed') {
        const finished = await this.finishSettingsFiles(journal);
        journal = finished.journal;
        if (finished.hostFailed) {
          hostFailed = true;
          unsettledOperationId = journal.operationId;
        }
      }
      if (journal.operationId !== undefined && journal.sequence !== undefined && !hostFailed && this.supportsCleanupOperation()) {
        await this.settleCoreCleanupOperation(journal.operationId, journal.sequence, journal.pendingHostFiles ?? []);
        await this.writeCleanupCursor({ version: 1, lastSequence: Math.max((await this.readCleanupCursor()).lastSequence, journal.sequence) });
        unsettledOperationId = undefined;
      }
      if (journal.beforeTextFiles === undefined) throw new Error('TEXT_CACHE_CLEANUP_JOURNAL_INVALID');
      if (!hostFailed && journal.hasMore === true) {
        if (continuePending) {
          return this.runSettingsTextCleanup(new ReaderWriteEvidence(), current, undefined, {
            accumulated: journal.beforeTextFiles,
            held: journal.heldChapters ?? [],
            removed: this.bytes(journal.removedContentBytes),
            hostFailed: false,
            partial: false,
            sequence: journal.sequence ?? 0,
          });
        }
        await this.writeSettings({
          ...journal,
          phase: 'host_completed',
          operationId: undefined,
          sequence: undefined,
          pendingHostChapters: undefined,
          cleanupError: CLEANUP_PARTIAL,
        }, { activeOperationId: null });
        return this.receipt(journal.beforeTextFiles, this.bytes(journal.removedContentBytes), CLEANUP_PARTIAL);
      }
      const result = await this.receipt(journal.beforeTextFiles, this.bytes(journal.removedContentBytes), journal.cleanupError);
      if (hostFailed) return result;
      return this.confirmSettings(result, unsettledOperationId);
    });
  }

  private supportsCleanupOperation(): boolean {
    return this.runtime.supportsCoreCapability?.('cache.storage.cleanup.operation.v1') === true;
  }

  private cleanupBatchOperationId(sequence: number): string {
    const hex = (length: number): string => {
      let out = '';
      while (out.length < length) {
        out += Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
      }
      return out.slice(0, length);
    };
    return `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}/${sequence}`;
  }

  private async applySettingsPendingReceipt(
    journal: SettingsTextCleanupJournal,
    receipt: JsonObject,
    current: () => boolean,
    finalizeIfNonTerminal: boolean,
  ): Promise<{
    accumulated: ReadingImageCleanupFile[];
    held: ReadingTextStorageChapter[];
    removed: number;
    hostFailed: boolean;
    partial: boolean;
    sequence: number;
    needMore: boolean;
    cleanupFailure?: string;
    unsettledOperationId?: string;
    unsettledSequence?: number;
    failedHostChapters: ReadingTextStorageChapter[];
    unsettledPendingHostFiles: JsonObject[];
  }> {
    let removed = journal.priorRemovedContentBytes === undefined ? 0 : this.bytes(journal.priorRemovedContentBytes);
    const accumulated = (journal.priorBeforeTextFiles ?? []).slice();
    const held = new Map<string, ReadingTextStorageChapter>();
    for (const chapter of this.unique(journal.priorRemovedChapters ?? [])) {
      held.set(this.key(chapter), chapter);
    }
    let hostFailed = journal.priorHostFailed === true;
    let partial = false;
    let sequence = journal.sequence ?? 0;
    const receiptSeq = this.bytes(receipt['sequence']);
    sequence = Math.max(sequence, receiptSeq);
    const receiptRemoved = this.bytes(receipt['removedContentBytes']);
    const chapters = this.chapters(receipt['removedChapters']).filter(chapter => !held.has(this.key(chapter)));
    const owned = this.protection.captureDownloadStorageValidity?.();
    const view = await this.storageView((): boolean => current() && owned?.() !== false);
    const keys = new Set(chapters.map(chapter => this.key(chapter)));
    const files = view.inventory.files.filter(file => file.textOwner !== undefined && keys.has(this.key(file.textOwner)));
    removed = this.sum(removed, receiptRemoved);
    accumulated.push(...files);
    chapters.forEach(chapter => held.set(this.key(chapter), chapter));
    const receiptError = typeof receipt['cleanupError'] === 'string' ? receipt['cleanupError'] as string : undefined;
    const remaining = Array.isArray(receipt['remainingChapters']) ? this.chapters(receipt['remainingChapters']) : [];
    const receiptPhase = typeof receipt['phase'] === 'string' ? receipt['phase'] : '';
    const hasMore = remaining.length > 0 || receiptPhase === 'interrupted';
    if (receiptError !== undefined) partial = true;
    const needMore = receiptError === undefined && receiptPhase !== 'settled' && (!finalizeIfNonTerminal || hasMore);
    const pendingHostFiles = Array.isArray(receipt['pendingHostFiles']) ? receipt['pendingHostFiles'] as JsonObject[] : this.hostFiles(chapters, view);
    const checkpoint: SettingsTextCleanupJournal = {
      version: 2,
      scope: 'text',
      phase: 'core_confirmed',
      operationId: journal.operationId,
      sequence: receiptSeq,
      removedContentBytes: removed,
      beforeTextFiles: accumulated.slice(),
      pendingHostChapters: chapters,
      pendingHostFiles,
      hasMore: hasMore && receiptError === undefined ? true : undefined,
      heldChapters: hasMore && receiptError === undefined ? Array.from(held.values()) : undefined,
      cleanupError: hostFailed || partial ? CLEANUP_PARTIAL : (hasMore && finalizeIfNonTerminal ? CLEANUP_PARTIAL : undefined),
    };
    this.acknowledged = checkpoint;
    await this.writeSettings(checkpoint, {
      lastSequence: receiptSeq,
      activeOperationId: receiptPhase === 'settled' ? null : journal.operationId,
    });
    this.acknowledged = undefined;
    const finished = await this.finishSettingsFiles(checkpoint);
    if (finished.hostFailed) hostFailed = true;
    const failedChapters = finished.hostFailed ? (finished.journal.pendingHostChapters ?? []) : [];
    let unsettledOperationId = receiptPhase !== 'settled' ? journal.operationId : undefined;
    if (journal.operationId !== undefined && receiptPhase !== 'settled' && !finished.hostFailed) {
      await this.settleCoreCleanupOperation(journal.operationId, receiptSeq, pendingHostFiles);
      await this.writeCleanupCursor({
        version: 1,
        lastSequence: Math.max((await this.readCleanupCursor()).lastSequence, receiptSeq),
      });
      unsettledOperationId = undefined;
    }
    const unsettledSequence = unsettledOperationId !== undefined ? receiptSeq : undefined;
    const cleanupFailure = hostFailed || partial || (finalizeIfNonTerminal && hasMore)
      ? (receiptError ?? CLEANUP_PARTIAL)
      : undefined;
    return {
      accumulated,
      held: Array.from(held.values()),
      removed,
      hostFailed,
      partial,
      sequence,
      needMore,
      cleanupFailure,
      unsettledOperationId,
      unsettledSequence,
      failedHostChapters: failedChapters,
      unsettledPendingHostFiles: unsettledOperationId !== undefined ? pendingHostFiles.slice() : [],
    };
  }

  private async resumePendingSettingsTextCleanup(journal: SettingsTextCleanupJournal,
    current: () => boolean): Promise<SharedDownloadCleanupResult> {
    let removed = journal.priorRemovedContentBytes === undefined ? 0 : this.bytes(journal.priorRemovedContentBytes);
    const accumulated = (journal.priorBeforeTextFiles ?? []).slice();
    const held = new Map<string, ReadingTextStorageChapter>();
    for (const chapter of this.unique(journal.priorRemovedChapters ?? [])) {
      held.set(this.key(chapter), chapter);
    }
    let hostFailed = journal.priorHostFailed === true;
    let partial = false;
    let sequence = journal.sequence ?? 0;
    let needMore = true;

    if (journal.operationId !== undefined && this.supportsCleanupOperation()) {
      const receipt = await this.queryCoreCleanupOperation(journal.operationId, current);
      if (receipt !== undefined) {
        const applied = await this.applySettingsPendingReceipt(journal, receipt, current, false);
        if (!applied.needMore) {
          const result = await this.receipt(applied.accumulated, applied.removed, applied.cleanupFailure ?? CLEANUP_PARTIAL);
          if (applied.hostFailed) return result;
          return this.confirmSettings(result, applied.unsettledOperationId);
        }
        return this.runSettingsTextCleanup(new ReaderWriteEvidence(), current, undefined, {
          accumulated: applied.accumulated,
          held: applied.held,
          removed: applied.removed,
          hostFailed: applied.hostFailed,
          partial: applied.partial,
          sequence: applied.sequence,
          unsettledOperationId: applied.unsettledOperationId,
          unsettledSequence: applied.unsettledSequence,
          failedHostChapters: applied.failedHostChapters,
          unsettledPendingHostFiles: applied.unsettledPendingHostFiles,
        });
      }
    }

    return this.runSettingsTextCleanup(new ReaderWriteEvidence(), current, undefined, {
      accumulated,
      held: Array.from(held.values()),
      removed,
      hostFailed,
      partial,
      sequence,
    });
  }

  private async queryCoreCleanupOperation(operationId: string, current: () => boolean): Promise<JsonObject | undefined> {
    try {
      const event = await this.runtime.request('cache.storage.cleanup.operation.query', { operationId },
        { canDispatch: current, canContinue: current });
      return event.data;
    } catch (error) {
      if (error instanceof ReaderCoreRequestError &&
        error.event.error.details?.['reason'] === 'STORAGE_CLEANUP_RECEIPT_UNAVAILABLE') {
        return undefined;
      }
      throw error;
    }
  }

  private async settleCoreCleanupOperation(operationId: string, sequence: number,
    acknowledgedHostFiles: JsonObject[]): Promise<void> {
    await this.runtime.request('cache.storage.cleanup.operation.settle',
      { operationId, sequence, acknowledgedHostFiles });
  }

  private async runSettingsTextCleanup(evidence: ReaderWriteEvidence, current: () => boolean,
    prior: SettingsTextCleanupJournal | undefined, resume?: SettingsTextCleanupResumeState): Promise<SharedDownloadCleanupResult> {
    const policy = await this.readPolicy();
    const accumulated: ReadingImageCleanupFile[] = resume === undefined ? [] : resume.accumulated.slice();
    const held = new Map<string, ReadingTextStorageChapter>();
    for (const chapter of resume?.held ?? []) held.set(this.key(chapter), chapter);
    let removed = resume?.removed ?? 0;
    let hostFailure: string | undefined = resume?.hostFailed ? CLEANUP_PARTIAL : undefined;
    let partial = resume?.partial ?? false;
    let pendingMore = false;
    let unsettledOperationId: string | undefined = resume?.unsettledOperationId;
    let unsettledSequence: number | undefined = resume?.unsettledSequence;
    const trackOperation = this.supportsCleanupOperation();
    const cursor = trackOperation ? await this.readCleanupCursor() : { version: 1 as const, lastSequence: 0 };
    let sequence = Math.max(resume?.sequence ?? 0, prior?.lastSequence ?? 0, cursor.lastSequence);
    const failedHostChapters = new Map<string, ReadingTextStorageChapter>(
      (resume?.failedHostChapters ?? []).map(chapter => [this.key(chapter), chapter]),
    );
    const failedPendingHostFiles = new Map<string, JsonObject>();
    let unsettledPendingHostFiles: JsonObject[] = (resume?.unsettledPendingHostFiles ?? []).slice();
    if (trackOperation && cursor.activeOperationId !== undefined && resume === undefined) {
      const owned = this.protection.captureDownloadStorageValidity?.();
      const view = await this.storageView((): boolean => current() && owned?.() !== false);
      const recovered = await this.recoverTrackedCleanup(cursor.activeOperationId, view, current);
      removed = this.sum(removed, recovered.removedBytes);
      recovered.removedChapters.forEach(chapter => held.set(this.key(chapter), chapter));
      const recoveredKeys = new Set(recovered.removedChapters.map(chapter => this.key(chapter)));
      const recoveredFiles = view.inventory.files.filter(
        file => file.textOwner !== undefined && recoveredKeys.has(this.key(file.textOwner)),
      );
      accumulated.push(...recoveredFiles);
      sequence = Math.max(sequence, recovered.sequence);
      if (!recovered.settled) {
        hostFailure = CLEANUP_PARTIAL;
        unsettledOperationId = cursor.activeOperationId;
        unsettledSequence = recovered.sequence;
        unsettledPendingHostFiles = recovered.pendingHostFiles.slice();
        for (const failed of recovered.failedChapters) {
          failedHostChapters.set(this.key(failed), failed);
        }
      }
      await this.writeCleanupCursor({ version: 1, lastSequence: sequence,
        activeOperationId: recovered.settled ? undefined : cursor.activeOperationId });
    }
    for (;;) {
      if (trackOperation && unsettledOperationId !== undefined) {
        partial = true;
        break;
      }
      const owned = this.protection.captureDownloadStorageValidity?.();
      const view = await this.storageView((): boolean => current() && owned?.() !== false);
      if (!view.current()) {
        if (held.size === 0 && !partial) throw new Error('TEXT_CACHE_CLEANUP_NOT_DISPATCHED');
        partial = true;
        break;
      }
      const packed = this.cleanupParams(view, true);
      view.bindings.protectedChapters = this.unique(
        (packed.params['protectedChapters'] as ReadingTextStorageChapter[]).concat(Array.from(held.values())),
      );
      packed.params['protectedChapters'] = view.bindings.protectedChapters;
      let operationId: string | undefined;
      let batchSequence: number | undefined;
      let data: JsonObject;
      try {
        if (trackOperation) {
          const dispatched = await this.dispatchTrackedCleanup(view, 'clear', policy.expiryDays, policy.capacityBytes,
            evidence, sequence, async (opId: string, seq: number): Promise<void> => {
              await this.writeSettings({
                version: 2, scope: 'text', phase: 'pending', operationId: opId, sequence: seq,
                priorRemovedContentBytes: removed, priorBeforeTextFiles: accumulated.slice(),
                priorRemovedChapters: Array.from(held.values()), priorHostFailed: hostFailure !== undefined,
              }, { activeOperationId: opId });
            }, undefined, packed.params);
          operationId = dispatched.operationId;
          batchSequence = dispatched.sequence;
          sequence = dispatched.sequence;
          removed = this.sum(removed, dispatched.recoveredBytes);
          dispatched.recoveredChapters.forEach(chapter => held.set(this.key(chapter), chapter));
          data = dispatched.data;
        } else {
          await this.writeSettings({
            version: 2, scope: 'text', phase: 'pending',
            priorRemovedContentBytes: removed, priorBeforeTextFiles: accumulated.slice(),
            priorRemovedChapters: Array.from(held.values()), priorHostFailed: hostFailure !== undefined,
          });
          data = await this.cleanupCore(view, 'clear', policy.expiryDays, policy.capacityBytes, evidence, undefined, undefined, packed.params);
        }
      } catch (error) {
        if (evidence.confirmation() === 'unknown') throw new Error('TEXT_CACHE_CLEANUP_UNCONFIRMED');
        if (held.size === 0 && !partial) { await this.writeSettings(prior); throw error; }
        partial = true;
        break;
      }
      evidence.confirmed();
      removed = this.sum(removed, data['removedContentBytes']);
      const chapters = this.chapters(data['removedChapters']).filter(chapter => !held.has(this.key(chapter)));
      const keys = new Set(chapters.map(chapter => this.key(chapter)));
      const files = view.inventory.files.filter(file => file.textOwner !== undefined && keys.has(this.key(file.textOwner)));
      accumulated.push(...files);
      chapters.forEach(chapter => held.set(this.key(chapter), chapter));
      const hasMore = data['hasMore'] === true || (packed.tokenOverflowDeferred && chapters.length > 0);
      const blocked = typeof data['cleanupError'] === 'string' || (data['hasMore'] === true && chapters.length === 0);
      if (blocked) partial = true;
      const pendingHostFiles = this.hostFiles(chapters, view);
      const checkpoint: SettingsTextCleanupJournal = {
        version: 2,
        scope: 'text',
        phase: 'core_confirmed',
        operationId,
        sequence: batchSequence,
        removedContentBytes: removed,
        beforeTextFiles: accumulated.slice(),
        pendingHostChapters: chapters,
        pendingHostFiles,
        hasMore: hasMore && !blocked ? true : undefined,
        heldChapters: hasMore && !blocked ? Array.from(held.values()) : undefined,
        cleanupError: hostFailure ?? (blocked || hasMore ? CLEANUP_PARTIAL : undefined),
      };
      this.acknowledged = checkpoint;
      await this.writeSettings(checkpoint, { lastSequence: batchSequence, activeOperationId: operationId });
      this.acknowledged = undefined;
      const finished = await this.finishSettingsFiles(checkpoint);
      if (finished.hostFailed) {
        hostFailure = CLEANUP_PARTIAL;
        if (operationId !== undefined) {
          unsettledOperationId = operationId;
          unsettledSequence = batchSequence;
          // Preserve the full operation-level pendingHostFiles verbatim for Core settle equality.
          unsettledPendingHostFiles = pendingHostFiles.slice();
        }
        for (const failed of finished.journal.pendingHostChapters ?? []) {
          failedHostChapters.set(this.key(failed), failed);
        }
        for (const entry of pendingHostFiles) {
          const ch = entry['chapter'] as ReadingTextStorageChapter | undefined;
          if (ch !== undefined && failedHostChapters.has(this.key(ch))) {
            failedPendingHostFiles.set(this.key(ch), entry);
          }
        }
        if (trackOperation) {
          if (hasMore && !blocked) {
            partial = true;
            pendingMore = true;
          }
          break;
        }
      } else if (operationId !== undefined && batchSequence !== undefined && trackOperation) {
        await this.settleCoreCleanupOperation(operationId, batchSequence, pendingHostFiles);
        await this.writeCleanupCursor({ version: 1, lastSequence: batchSequence });
      }
      if (blocked || !hasMore || !current()) {
        if (hasMore && !blocked && !current()) partial = true;
        break;
      }
    }
    const result = await this.receipt(accumulated, removed, hostFailure ?? (partial ? CLEANUP_PARTIAL : undefined));
    if (hostFailure !== undefined) {
      await this.writeSettings({
        version: 2,
        scope: 'text',
        phase: 'core_confirmed',
        operationId: unsettledOperationId,
        sequence: unsettledOperationId !== undefined ? unsettledSequence : undefined,
        removedContentBytes: removed,
        beforeTextFiles: accumulated.slice(),
        pendingHostChapters: Array.from(failedHostChapters.values()),
        pendingHostFiles: unsettledOperationId !== undefined
          ? unsettledPendingHostFiles.slice()
          : Array.from(failedPendingHostFiles.values()),
        hasMore: pendingMore ? true : undefined,
        heldChapters: pendingMore ? Array.from(held.values()) : undefined,
        cleanupError: hostFailure,
      }, unsettledOperationId !== undefined ? { activeOperationId: unsettledOperationId } : undefined);
      return result;
    }
    return this.confirmSettings(result, unsettledOperationId);
  }

  private async finishSettingsFiles(journal: SettingsTextCleanupJournal): Promise<{ journal: SettingsTextCleanupJournal; hostFailed: boolean }> {
    if (journal.beforeTextFiles === undefined || journal.pendingHostChapters === undefined) throw new Error('TEXT_CACHE_CLEANUP_JOURNAL_INVALID');
    let hostFailed = false;
    let error = journal.cleanupError;
    const view = await this.storageView(this.protection.captureDownloadStorageValidity?.());
    const hold = this.holdSet(view);
    const tokenMap = this.tokenMapFromPendingHostFiles(journal.pendingHostFiles);
    const failedChapters: ReadingTextStorageChapter[] = [];
    for (const chapter of journal.pendingHostChapters) {
      const allowed = tokenMap !== undefined
        ? (tokenMap.get(this.key(chapter)) ?? new Set<string>())
        : undefined;
      if (!await this.releaseFiles(journal.beforeTextFiles, chapter, view.current, hold, allowed)) {
        hostFailed = true;
        error = CLEANUP_PARTIAL;
        failedChapters.push(chapter);
      }
    }
    journal.phase = hostFailed ? 'core_confirmed' : 'host_completed';
    journal.pendingHostChapters = hostFailed ? failedChapters : undefined;
    journal.cleanupError = hostFailed ? error : (journal.hasMore === true ? CLEANUP_PARTIAL : undefined);
    await this.writeSettings(journal);
    return { journal, hostFailed };
  }

  private async confirmSettings(result: SharedDownloadCleanupResult, unsettledOperationId?: string): Promise<SharedDownloadCleanupResult> {
    await this.writeSettings(
      { version: 2, scope: 'text', phase: 'confirmed', result },
      { activeOperationId: unsettledOperationId ?? null },
    );
    return result;
  }

  private journalPath(): string { return this.privatePath('reader-offline/storage-cleanup-journal-v1.json'); }
  private async readUnifiedJournal(): Promise<UnifiedCleanupJournal> {
    const path = this.journalPath();
    const dir = path.slice(0, path.lastIndexOf('/'));
    let activation: UnifiedJournalActivation | undefined;
    let parsed: UnifiedCleanupJournal | undefined;
    if (this.runtime.readLibraryBackupIdentity !== undefined) {
      const state = await readLibraryActivationState(this.runtime);
      if (state.status !== 'ok' || state.identity === undefined) {
        throw new Error('DOWNLOAD_STORAGE_ACTIVATION_UNAVAILABLE');
      }
      activation = { libraryId: state.identity.libraryId, writerInstanceId: state.identity.writerInstanceId ?? '' };
      try {
        parsed = await this.readJson<UnifiedCleanupJournal>(path, false);
      } catch (_) {
        await quarantineCorruptSnapshotFile(path, dir, 'corrupt-journal').catch((): void => {});
        return { version: 1, libraryId: activation.libraryId, writerInstanceId: activation.writerInstanceId, lastSequence: 0 };
      }
      if (parsed !== undefined && matchesLibraryActivation(parsed, state) !== 'match') {
        await quarantineCorruptSnapshotFile(path, dir, 'foreign-activation').catch((): void => {});
        return { version: 1, libraryId: activation.libraryId, writerInstanceId: activation.writerInstanceId, lastSequence: 0 };
      }
    } else {
      parsed = await this.readJson<UnifiedCleanupJournal>(path, true);
    }
    const lastSequence = parsed?.version === 1 && typeof parsed.lastSequence === 'number' &&
      Number.isSafeInteger(parsed.lastSequence) && parsed.lastSequence >= 0 ? parsed.lastSequence : 0;
    const activeOperationId = parsed?.version === 1 && typeof parsed.activeOperationId === 'string' &&
      parsed.activeOperationId.length > 0 ? parsed.activeOperationId : undefined;
    const settings = parsed?.version === 1 ? parsed.settings : undefined;
    const result: UnifiedCleanupJournal = {
      version: 1,
      libraryId: activation?.libraryId ?? parsed?.libraryId,
      writerInstanceId: activation?.writerInstanceId ?? parsed?.writerInstanceId,
      lastSequence,
    };
    if (activeOperationId !== undefined) result.activeOperationId = activeOperationId;
    if (settings !== undefined) result.settings = settings;
    return result;
  }
  private async writeUnifiedJournal(journal: UnifiedCleanupJournal): Promise<void> {
    let next: UnifiedCleanupJournal = journal;
    if (this.runtime.readLibraryBackupIdentity !== undefined) {
      const state = await readLibraryActivationState(this.runtime);
      if (state.status !== 'ok' || state.identity === undefined) {
        throw new Error('DOWNLOAD_STORAGE_ACTIVATION_UNAVAILABLE');
      }
      next = {
        version: journal.version,
        libraryId: state.identity.libraryId,
        writerInstanceId: state.identity.writerInstanceId,
        lastSequence: journal.lastSequence,
      };
      if (journal.activeOperationId !== undefined) next.activeOperationId = journal.activeOperationId;
      if (journal.settings !== undefined) next.settings = journal.settings;
    }
    await this.writeJson(this.journalPath(), next);
  }
  private async readCleanupCursor(): Promise<CleanupCursor> {
    const journal = await this.readUnifiedJournal();
    return journal.activeOperationId !== undefined
      ? { version: 1, lastSequence: journal.lastSequence, activeOperationId: journal.activeOperationId }
      : { version: 1, lastSequence: journal.lastSequence };
  }
  private async writeCleanupCursor(cursor: CleanupCursor): Promise<void> {
    const journal = await this.readUnifiedJournal();
    const next: UnifiedCleanupJournal = {
      version: 1,
      libraryId: journal.libraryId,
      writerInstanceId: journal.writerInstanceId,
      lastSequence: cursor.lastSequence,
    };
    if (cursor.activeOperationId !== undefined) next.activeOperationId = cursor.activeOperationId;
    if (journal.settings !== undefined) next.settings = journal.settings;
    await this.writeUnifiedJournal(next);
  }
  private async recoverTrackedCleanup(operationId: string, view: StorageView, current: () => boolean):
    Promise<{
      sequence: number;
      removedBytes: number;
      removedChapters: ReadingTextStorageChapter[];
      failedChapters: ReadingTextStorageChapter[];
      pendingHostFiles: JsonObject[];
      settled: boolean;
    }> {
    const receipt = await this.queryCoreCleanupOperation(operationId, current);
    if (receipt === undefined) {
      return { sequence: 0, removedBytes: 0, removedChapters: [], failedChapters: [], pendingHostFiles: [], settled: true };
    }
    const sequence = this.bytes(receipt['sequence']);
    const removedBytes = this.bytes(receipt['removedContentBytes']);
    const removedChapters = this.chapters(receipt['removedChapters']);
    if (receipt['phase'] === 'settled') {
      return { sequence, removedBytes, removedChapters, failedChapters: [], pendingHostFiles: [], settled: true };
    }
    const pendingHostFiles = Array.isArray(receipt['pendingHostFiles']) ? receipt['pendingHostFiles'] as JsonObject[] : undefined;
    const hold = this.holdSet(view);
    const tokenMap = this.tokenMapFromPendingHostFiles(pendingHostFiles);
    const failedChapters: ReadingTextStorageChapter[] = [];
    for (const chapter of removedChapters) {
      const allowed = tokenMap !== undefined
        ? (tokenMap.get(this.key(chapter)) ?? new Set<string>())
        : undefined;
      if (!await this.releaseFiles(view.inventory.files, chapter, view.current, hold, allowed)) failedChapters.push(chapter);
    }
    if (failedChapters.length > 0) {
      return {
        sequence,
        removedBytes,
        removedChapters,
        failedChapters,
        pendingHostFiles: pendingHostFiles ?? [],
        settled: false,
      };
    }
    await this.settleCoreCleanupOperation(operationId, sequence, pendingHostFiles ?? []);
    return { sequence, removedBytes, removedChapters, failedChapters: [], pendingHostFiles: [], settled: true };
  }
  private async dispatchTrackedCleanup(view: StorageView, reason: Cleanup, expiryDays: number, capacityBytes: number,
    evidence: ReaderWriteEvidence | undefined, startSequence: number,
    beforeDispatch?: (operationId: string, sequence: number) => Promise<void>,
    onPartialRecovery?: (removedBytes: number) => void,
    prepackedParams?: JsonObject):
    Promise<{ operationId: string; sequence: number; data: JsonObject; recoveredBytes: number; recoveredChapters: ReadingTextStorageChapter[] }> {
    let baseSeq = startSequence;
    let recoveredBytes = 0;
    const recoveredChapters: ReadingTextStorageChapter[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const seq = baseSeq + 1;
      const opId = this.cleanupBatchOperationId(seq);
      if (beforeDispatch !== undefined) await beforeDispatch(opId, seq);
      else await this.writeCleanupCursor({ version: 1, lastSequence: baseSeq, activeOperationId: opId });
      try {
        const data = await this.cleanupCore(view, reason, expiryDays, capacityBytes, evidence, opId, seq, prepackedParams);
        return { operationId: opId, sequence: seq, data, recoveredBytes, recoveredChapters };
      } catch (error) {
        const details = error instanceof ReaderCoreRequestError ? error.event.error.details : undefined;
        const reasonCode = details?.['reason'];
        if (attempt < 2 && details?.['nonExecution'] === true && details?.['domain'] === 'cacheStorageCleanup') {
          if (reasonCode === 'busy' && details['legacyCacheClearBusy'] === true) {
            throw error;
          }
          if (reasonCode === 'busy' && typeof details['activeOperationId'] === 'string' &&
            (details['activeOperationId'] as string).length > 0) {
            const recovered = await this.recoverTrackedCleanup(details['activeOperationId'] as string, view, view.current);
            recoveredBytes = this.sum(recoveredBytes, recovered.removedBytes);
            recoveredChapters.push(...recovered.removedChapters);
            baseSeq = Math.max(baseSeq, recovered.sequence);
            await this.writeCleanupCursor({ version: 1, lastSequence: baseSeq,
              activeOperationId: recovered.settled ? undefined : details['activeOperationId'] as string });
            if (!recovered.settled) throw error;
            continue;
          }
          if (reasonCode === 'sequence_conflict' && typeof details['headSequence'] === 'number' &&
            Number.isSafeInteger(details['headSequence']) && (details['headSequence'] as number) >= 0) {
            baseSeq = details['headSequence'] as number;
            await this.writeCleanupCursor({ version: 1, lastSequence: baseSeq });
            continue;
          }
        }
        // Check whether Core committed a partial prefix before returning an inventory/cancel error.
        if (beforeDispatch === undefined && evidence === undefined) {
          try {
            const partial = await this.recoverTrackedCleanup(opId, view, view.current);
            if (partial.sequence === seq && (partial.removedChapters.length > 0 || partial.removedBytes > 0)) {
              onPartialRecovery?.(partial.removedBytes);
              await this.writeCleanupCursor({ version: 1, lastSequence: seq, activeOperationId: partial.settled ? undefined : opId });
            }
          } catch (_) { /* Preserve original Core failure; activeOperationId remains in cursor. */ }
        }
        throw error;
      }
    }
    throw new Error('DOWNLOAD_STORAGE_CLEANUP_RETRY_EXHAUSTED');
  }

  private async writeSettings(
    settings?: SettingsTextCleanupJournal,
    cursorUpdate?: UnifiedJournalCursorUpdate,
  ): Promise<void> {
    const journal = await this.readUnifiedJournal();
    const next: UnifiedCleanupJournal = {
      version: 1,
      libraryId: journal.libraryId,
      writerInstanceId: journal.writerInstanceId,
      lastSequence: cursorUpdate?.lastSequence !== undefined
        ? Math.max(journal.lastSequence, cursorUpdate.lastSequence)
        : journal.lastSequence,
    };
    if (cursorUpdate?.activeOperationId === null) {
      // Explicitly clear unsettled op id once settled or idle.
    } else if (cursorUpdate?.activeOperationId !== undefined) {
      next.activeOperationId = cursorUpdate.activeOperationId;
    } else if (journal.activeOperationId !== undefined) {
      next.activeOperationId = journal.activeOperationId;
    }
    if (settings !== undefined) next.settings = settings;
    await this.writeUnifiedJournal(next);
  }

  private async storageView(current: () => boolean = (): boolean => true): Promise<StorageView> {
    const [inventory, legacyProtection, binding] = await Promise.all([
      this.disk.captureReadingStorageInventory(), this.completedQueue(), this.protection.readDownloadStorageBindings(),
    ]);
    const facts = await this.disk.readingStorageFacts(inventory);
    const protectedText = this.unique(binding.protectedChapters.concat(legacyProtection).map(projectTextOwner));
    const images = this.projectImages(facts, new Set(binding.retainedChapters.map(chapter => this.key(chapter))),
      new Set(protectedText.map(chapter => this.key(chapter))));
    const bindings: SharedDownloadStorageBindings = { retainedChapters: this.unique(binding.retainedChapters.map(projectTextOwner)),
      protectedChapters: this.unique(protectedText.concat(images.protectedChapters)) };
    return { inventory, bindings, images, availableBytes: facts.availableBytes, current };
  }

  private projectImages(facts: ReadingImageStorageFacts, retained: Set<string>, protectedText: Set<string>): HostImages {
    const chapters = new Map<string, ImageChapter>(), bookBytes = new Map<string, number>();
    const active = new Map<string, ReadingTextStorageChapter>(), cleanable: ReclaimableImages[] = [];
    let totalBytes = 0, retainedBytes = 0, automaticTextBytes = 0, unattributed = false, classificationKnown = true;
    for (const aliases of facts.physicalFiles) {
      const bytes = aliases[0].size, books = new Set<string>(), textChapters = new Set<string>();
      let keep = false, release = true;
      for (const file of aliases) {
        if (file.live) release = false;
        if (file.textOwner !== undefined) {
          const chapter = file.textOwner, key = this.key(chapter);
          const row: ImageChapter = chapters.get(key) ?? { sourceId: chapter.sourceId, bookId: chapter.bookId,
            chapterIndex: chapter.chapterIndex, contentBytes: 0, cachedAtSeconds: 0 };
          if (!textChapters.has(key)) row.contentBytes += bytes;
          row.cachedAtSeconds = Math.max(row.cachedAtSeconds, Math.floor(Number(file.mtime) / 1e9));
          const token = this.fileToken(file);
          if (token.length > 0 && row.fileTokens?.includes(token) !== true) {
            row.fileTokens = row.fileTokens ?? [];
            row.fileTokens.push(token);
          }
          chapters.set(key, row); textChapters.add(key);
          books.add(JSON.stringify([chapter.sourceId, chapter.bookId]));
          if (file.live || aliases.length > 1 || this.protection.protectsDownloadStorageChapter?.(chapter) === true) {
            active.set(key, projectTextOwner(chapter));
          }
          if (chapter.sourceId === 'local' || retained.has(key)) keep = true;
          if (protectedText.has(key) || active.has(key)) release = false;
        } else if (file.owners.length > 0) {
          for (const owner of file.owners) {
            books.add(JSON.stringify([owner.sourceId, owner.bookId]));
            const status = facts.mangaClass(owner);
            if (status === undefined || status === 'unknown' || status === 'missing') classificationKnown = false;
            if (!file.external && status === 'download') keep = true;
            if (!(status === 'cache' || (file.external && status === 'download'))) release = false;
          }
        } else {
          release = false;
          if (!file.path.includes('/.clear/')) { unattributed = true; classificationKnown = false; }
        }
      }
      if (!keep && textChapters.size > 0) automaticTextBytes += bytes;
      for (const book of books) bookBytes.set(book, (bookBytes.get(book) ?? 0) + bytes);
      totalBytes += bytes;
      if (keep) retainedBytes += bytes;
      else if (release) cleanable.push({ bytes, textChapters });
    }
    return { chapters: Array.from(chapters.values()), protectedChapters: Array.from(active.values()), bookBytes, cleanable,
      totalBytes, retainedBytes, automaticTextBytes, unattributed, classificationKnown };
  }

  private cleanableBytes(view: StorageView, protectedChapters: ReadingTextStorageChapter[]): number | undefined {
    if (!this.disk.isReadingStorageInventoryCurrent(view.inventory)) return undefined;
    const protectedKeys = new Set(protectedChapters.map(chapter => this.key(chapter)));
    return view.images.cleanable.reduce((sum, item) => sum +
      (Array.from(item.textChapters).some(key => protectedKeys.has(key)) ? 0 : item.bytes), 0);
  }

  private cleanupParams(view: StorageView, forCleanup: boolean): { params: JsonObject; tokenOverflowDeferred: boolean } {
    const { retainedChapters, protectedChapters } = view.bindings;
    const hold = forCleanup ? this.holdSet(view) : undefined;
    const host: ImageChapter[] = [];
    const deferredProtected: ReadingTextStorageChapter[] = [];
    let tokenTotal = 0;
    let tokenOverflowDeferred = false;
    let includedTokenChapter = false;
    for (const chapter of view.images.chapters) {
      const tokens = chapter.fileTokens ?? [];
      const summaryRow: ImageChapter = {
        sourceId: chapter.sourceId,
        bookId: chapter.bookId,
        chapterIndex: chapter.chapterIndex,
        contentBytes: chapter.contentBytes,
        cachedAtSeconds: chapter.cachedAtSeconds,
      };
      if (tokens.length === 0 || (hold !== undefined && (chapter.sourceId === 'local' || hold.has(this.key(chapter))))) {
        host.push(summaryRow);
      } else if (tokenTotal + tokens.length <= 4096) {
        tokenTotal += tokens.length;
        includedTokenChapter = true;
        host.push(chapter);
      } else {
        host.push(summaryRow);
        if (forCleanup && includedTokenChapter) {
          tokenOverflowDeferred = true;
          deferredProtected.push({
            sourceId: chapter.sourceId,
            bookId: chapter.bookId,
            chapterIndex: chapter.chapterIndex,
          });
        }
      }
    }
    const mergedProtected = deferredProtected.length > 0
      ? this.unique(protectedChapters.concat(deferredProtected))
      : protectedChapters;
    if (Math.max(retainedChapters.length, mergedProtected.length, host.length) > 100000) throw new Error('DOWNLOAD_STORAGE_SCOPE_CAPACITY');
    return { params: { retainedChapters, protectedChapters: mergedProtected, hostImageChapters: host }, tokenOverflowDeferred };
  }

  private params(view: StorageView, forCleanup: boolean = false): JsonObject {
    return this.cleanupParams(view, forCleanup).params;
  }

  private async cleanupCore(view: StorageView, reason: Cleanup, expiryDays: number, capacityBytes: number,
    evidence?: ReaderWriteEvidence, operationId?: string, sequence?: number, prepackedParams?: JsonObject): Promise<JsonObject> {
    const canDispatch = (): boolean => view.current() && this.disk.isReadingStorageInventoryCurrent(view.inventory);
    const params = prepackedParams !== undefined ? { ...prepackedParams } : this.params(view, true);
    params['reason'] = reason;
    params['nowSeconds'] = Math.floor(Date.now() / 1000);
    params['ttlSeconds'] = expiryDays * 86400;
    params['capacityBytes'] = capacityBytes;
    if (evidence !== undefined) params['contentScope'] = 'text';
    if (operationId !== undefined && sequence !== undefined) {
      params['operationId'] = operationId;
      params['sequence'] = sequence;
    }
    try {
      const event = await this.runtime.request('cache.storage.cleanup', params, { canDispatch, canContinue: canDispatch,
        onDispatch: (): void => { evidence?.dispatched(); } });
      this.check(event.data);
      return event.data;
    } catch (error) {
      if (isReaderCoreTransactionPendingError(error) || (error instanceof ReaderCoreRequestError &&
        error.event.error.details?.['nonExecution'] === true)) evidence?.rejectedBeforeExecution();
      throw error;
    }
  }

  private async releaseFiles(files: ReadingImageCleanupFile[], chapter: ReadingTextStorageChapter,
    current: () => boolean, hold?: Set<string>, allowedTokens?: Set<string>): Promise<boolean> {
    if (hold !== undefined && hold.has(this.key(chapter))) return false;
    const selected = files.filter((file): boolean => {
      if (file.textOwner === undefined || this.key(file.textOwner) !== this.key(chapter)) return false;
      if (allowedTokens !== undefined) return allowedTokens.has(this.fileToken(file as ReadingInventoryFile));
      return true;
    });
    if (selected.length === 0) return true;
    const guarded = (): boolean => current() && this.protection.protectsDownloadStorageChapter?.(chapter) !== true;
    if (!guarded()) return false;
    await this.disk.clearChapter(chapter.sourceId, chapter.bookId, chapter.chapterIndex, selected, guarded);
    return true;
  }

  private holdSet(view: StorageView): Set<string> {
    return new Set(view.bindings.protectedChapters.concat(view.bindings.retainedChapters).map(chapter => this.key(chapter)));
  }

  private tokenMapFromPendingHostFiles(pendingHostFiles?: JsonObject[]): Map<string, Set<string>> | undefined {
    if (pendingHostFiles === undefined) return undefined;
    const map = new Map<string, Set<string>>();
    for (const entry of pendingHostFiles) {
      const ch = entry['chapter'] as ReadingTextStorageChapter | undefined;
      if (ch === undefined || typeof ch.sourceId !== 'string' || typeof ch.bookId !== 'string' ||
        typeof ch.chapterIndex !== 'number') continue;
      const rawTokens = Array.isArray(entry['fileTokens']) ? entry['fileTokens'] as unknown[] : [];
      const tokens = new Set<string>();
      for (const token of rawTokens) {
        if (typeof token === 'string' && token.length > 0) tokens.add(token);
      }
      map.set(this.key(ch), tokens);
    }
    return map;
  }

  private async receipt(files: ReadingImageCleanupFile[], bytes: number, cleanupError?: string): Promise<SharedDownloadCleanupResult> {
    const actual = await this.disk.readingStorageCleanupReceipt({ files });
    let summary: DownloadStorageSummary = {};
    try { summary = await this.summary(); } catch (_) { /* The Core and disk deletion receipts already stand. */ }
    return { removedContentBytes: bytes, deletedBytes: actual.deletedBytes, deletedFiles: actual.deletedFiles, cleanupError,
      totalBytes: summary.totalBytes, retainedBytes: summary.retainedBytes, automaticBytes: summary.automaticBytes,
      availableBytes: summary.availableBytes, cleanableBytes: summary.cleanableBytes };
  }

  private check(data: JsonObject): void {
    if (this.sum(data['retainedBytes'], data['automaticBytes']) !== this.bytes(data['totalBytes']) ||
      this.bytes(data['cleanableBytes']) > this.bytes(data['automaticBytes']) || typeof data['hasMore'] !== 'boolean') {
      throw new Error('DOWNLOAD_STORAGE_MEASUREMENT_INVALID');
    }
    this.chapters(data['protectedChapters']);
    this.chapters(data['removedChapters']);
  }

  private chapters(value: unknown): ReadingTextStorageChapter[] {
    if (!Array.isArray(value)) throw new Error('DOWNLOAD_STORAGE_SCOPE_UNAVAILABLE');
    return value.map((raw): ReadingTextStorageChapter => {
      const row = raw as ReadingTextStorageChapter;
      if (row === null || typeof row !== 'object' || typeof row.sourceId !== 'string' || row.sourceId.length === 0 ||
        typeof row.bookId !== 'string' || row.bookId.length === 0) throw new Error('DOWNLOAD_STORAGE_SCOPE_INVALID');
      return { sourceId: row.sourceId, bookId: row.bookId, chapterIndex: this.bytes(row.chapterIndex) };
    });
  }

  private fileToken(file: ReadingInventoryFile): string {
    const raw = (file.physicalKey.length > 0 ? file.physicalKey : file.path).replace(/[^!-~]/g, '_');
    return raw.length <= 128 ? raw : raw.slice(-128);
  }
  private hostFiles(chapters: ReadingTextStorageChapter[], view: StorageView): JsonObject[] {
    const tokensByKey = new Map(view.images.chapters.map(chapter => [this.key(chapter), chapter.fileTokens ?? []]));
    return chapters.flatMap((chapter): JsonObject[] => {
      const fileTokens = tokensByKey.get(this.key(chapter));
      return fileTokens !== undefined ? [{ chapter: { sourceId: chapter.sourceId, bookId: chapter.bookId, chapterIndex: chapter.chapterIndex }, fileTokens }] : [];
    });
  }
  private key(chapter: ReadingTextStorageChapter): string { return JSON.stringify([chapter.sourceId, chapter.bookId, chapter.chapterIndex]); }
  private unique(chapters: ReadingTextStorageChapter[]): ReadingTextStorageChapter[] {
    return Array.from(new Map(chapters.map(chapter => [this.key(chapter), chapter])).values());
  }
  private bytes(value: unknown): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('DOWNLOAD_STORAGE_MEASUREMENT_INVALID');
    return value;
  }
  private sum(first: unknown, second: unknown): number { return this.bytes(this.bytes(first) + this.bytes(second)); }

  private serial<T>(run: () => Promise<T>, preserveMeasured: boolean = false, blocksForeground: boolean = true): Promise<T> {
    if (blocksForeground) this.writing += 1;
    this.revision += 1;
    if (!preserveMeasured) this.measured = undefined;
    const work = this.tail.then(run);
    const done = (): void => {
      if (blocksForeground) this.writing -= 1;
      this.revision += 1;
      if (!preserveMeasured) this.measured = undefined;
    };
    const settled = work.then(done, done);
    this.tail = settled;
    if (blocksForeground) {
      this.blockingTail = this.blockingTail.then((): Promise<void> => settled);
    }
    return work;
  }
}
