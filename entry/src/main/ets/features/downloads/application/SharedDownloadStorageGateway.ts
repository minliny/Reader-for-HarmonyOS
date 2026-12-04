import { ReaderCoreRequestError, isReaderCoreTransactionPendingError, type JsonObject } from '@reader/core-harmony';
import fileIo from '@ohos.file.fs';
import type { BusinessError } from '@ohos.base';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import type { ReadingGatewayRuntime } from '../../../app/services/ReadingRuntimePort';
import type {
  ReadingImageDiskCache, ReadingImageStorageSnapshot, ReadingTextStorageChapter,
  ReadingImageCleanupFile, SharedDownloadStoragePolicy,
} from '../../../platform/reading-resources/ReadingImageDiskCache';

export interface SharedDownloadStorageBindings {
  retainedChapters: ReadingTextStorageChapter[];
  protectedChapters: ReadingTextStorageChapter[];
}
export interface SharedDownloadStorageRuntime extends ReadingGatewayRuntime {
  readDownloadStorageBindings(): Promise<SharedDownloadStorageBindings>;
  captureDownloadStorageValidity?(): () => boolean;
  protectsDownloadStorageChapter?(chapter: ReadingTextStorageChapter): boolean;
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
export interface SharedDownloadStoragePolicyResult extends SharedDownloadStoragePolicy { maintenanceMessage?: string; }
export interface SettingsTextCleanupJournal {
  version: 2;
  scope: 'text';
  phase: 'pending' | 'core_confirmed' | 'host_completed' | 'confirmed';
  result?: SharedDownloadCleanupResult;
  removedContentBytes?: number;
  beforeTextFiles?: ReadingImageCleanupFile[];
  pendingHostChapters?: ReadingTextStorageChapter[];
  cleanupError?: string;
}
type Cleanup = 'clear' | 'capacity' | 'expiry';
interface StorageView {
  inventory: ReadingImageStorageSnapshot;
  bindings: SharedDownloadStorageBindings;
  current: () => boolean;
}

const PREFETCH_HEADROOM = 32 * 1024 * 1024;
const CLEANUP_PARTIAL = 'TEXT_CACHE_CLEANUP_PARTIAL';

export class SharedDownloadStorageGateway {
  private tail: Promise<void> = Promise.resolve();
  private writing: number = 0;
  private revision: number = 0;
  private maintenanceAt: number = 0;
  private legacy?: Promise<ReadingTextStorageChapter[]>;
  private measured?: Promise<DownloadStorageSummary>;
  private inventory?: ReadingImageStorageSnapshot;
  private imageBytes: Map<string, number | undefined> = new Map();
  private unattributed: boolean = true;
  private acknowledged?: SettingsTextCleanupJournal;

  private readonly runtime: SharedDownloadStorageRuntime;
  private readonly disk: ReadingImageDiskCache;

  constructor(runtime: SharedDownloadStorageRuntime, disk: ReadingImageDiskCache) {
    this.runtime = runtime;
    this.disk = disk;
  }

  readPolicy(): Promise<SharedDownloadStoragePolicy> { return this.disk.readPolicy(); }
  hasActiveMutation(): boolean { return this.writing > 0; }
  waitForActiveMutation(): Promise<void> { return this.tail; }

  async canPrefetchTextChapter(current: () => boolean): Promise<boolean> {
    if (!current() || this.hasActiveMutation()) return false;
    const revision = this.revision;
    try {
      const owned = this.runtime.captureDownloadStorageValidity?.();
      const capacity = await this.disk.mangaStorageCapacity();
      const required = capacity.systemReserveBytes + PREFETCH_HEADROOM;
      if (capacity.freeBytes < required || capacity.cacheBudgetBytes < PREFETCH_HEADROOM || !current()) return false;
      const usage = await this.summary();
      return current() && revision === this.revision && owned?.() !== false && this.inventory !== undefined &&
        this.disk.isReadingStorageInventoryCurrent(this.inventory) &&
        this.bytes(usage.automaticBytes) <= capacity.cacheBudgetBytes - PREFETCH_HEADROOM &&
        this.bytes(usage.availableBytes) >= required;
    } catch (_) { return false; }
  }

  bookImageBytes(sourceId: string, bookId: string): number | undefined {
    if (this.inventory === undefined || !this.disk.isReadingStorageInventoryCurrent(this.inventory)) return undefined;
    const key = JSON.stringify([sourceId, bookId]);
    if (this.imageBytes.has(key)) return this.imageBytes.get(key);
    return this.unattributed ? undefined : 0;
  }

  async restoreLegacyProtection(): Promise<void> { await this.completedQueue(); }

  async completedBooks(): Promise<ReadingTextStorageChapter[]> {
    const books = new Map<string, ReadingTextStorageChapter>();
    for (const chapter of await this.completedQueue()) books.set(JSON.stringify([chapter.sourceId, chapter.bookId]), chapter);
    return Array.from(books.values());
  }

  async confirmExplicitDeletion(sourceId: string, bookId: string, chapterIndexes?: number[]): Promise<void> {
    const chapters = await this.completedQueue();
    const target = chapterIndexes === undefined ? undefined : new Set(chapterIndexes);
    this.legacy = Promise.resolve(chapters.filter(chapter => chapter.sourceId !== sourceId || chapter.bookId !== bookId ||
      (target !== undefined && !target.has(chapter.chapterIndex))));
    this.revision += 1;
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
    this.legacy = work();
    void this.legacy.catch((): void => { this.legacy = undefined; });
    return this.legacy;
  }

  summary(): Promise<DownloadStorageSummary> {
    if (this.measured !== undefined) return this.measured;
    const current = this.runtime.captureDownloadStorageValidity?.() ?? ((): boolean => true);
    const work = async (): Promise<DownloadStorageSummary> => {
      const view = await this.storageView(current);
      const data = (await this.runtime.request('cache.storage.summary', this.params(view), { timeoutMs: 30000 })).data;
      this.check(data);
      const retained = new Set(view.bindings.retainedChapters.map(chapter => this.key(chapter)));
      const protectedChapters = new Set(view.bindings.protectedChapters.concat(this.chapters(data['protectedChapters']))
        .map(chapter => this.key(chapter)));
      const images = await this.disk.readingStorageSummary(view.inventory, chapter => ({
        retained: chapter.sourceId === 'local' || retained.has(this.key(chapter)), inUse: protectedChapters.has(this.key(chapter)),
      }));
      this.imageBytes = await this.disk.readingStorageBookIndex(view.inventory);
      this.unattributed = this.disk.hasUnattributedReadingStorageFiles(view.inventory);
      this.inventory = view.inventory;
      return { totalBytes: this.sum(data['totalBytes'], images.totalBytes), retainedBytes: this.sum(data['retainedBytes'], images.retainedBytes),
        automaticBytes: this.sum(data['automaticBytes'], images.automaticBytes),
        cleanableBytes: images.cleanableBytes === undefined ? undefined : this.sum(data['cleanableBytes'], images.cleanableBytes),
        availableBytes: images.availableBytes };
    };
    const promise = work();
    this.measured = promise;
    const clear = (): void => { if (this.measured === promise) this.measured = undefined; };
    void promise.then(clear, clear);
    return promise;
  }

  configurePolicy(policy: SharedDownloadStoragePolicy): Promise<SharedDownloadStoragePolicyResult> {
    return this.serial(async (): Promise<SharedDownloadStoragePolicyResult> => {
      const saved = await this.disk.configurePolicy(policy);
      try { await this.clean('expiry'); await this.clean('capacity'); }
      catch (_) { return { capacityBytes: saved.capacityBytes, expiryDays: saved.expiryDays, maintenanceMessage: '设置已保存，自动清理暂未完成' }; }
      return saved;
    });
  }

  maintainAutomaticStorage(): Promise<void> {
    return this.serial(async (): Promise<void> => {
      if (Date.now() - this.maintenanceAt < 10 * 60 * 1000) return;
      await this.clean('expiry');
      await this.clean('capacity');
      this.maintenanceAt = Date.now();
    });
  }

  cleanup(): Promise<SharedDownloadCleanupResult> { return this.serial(() => this.clean('clear')); }

  private async clean(reason: Cleanup): Promise<SharedDownloadCleanupResult> {
    const before = await this.disk.captureReadingStorageInventory();
    let removed = 0;
    let failure: string | undefined;
    try {
      if (reason === 'clear') await this.disk.clearMangaRebuildableCache();
      else await this.disk.maintainMangaStorage(reason);
      const policy = await this.readPolicy();
      for (;;) {
        const view = await this.storageView(this.runtime.captureDownloadStorageValidity?.());
        let capacity = policy.capacityBytes;
        if (reason === 'capacity') {
          const retained = new Set(view.bindings.retainedChapters.map(chapter => this.key(chapter)));
          const protectedChapters = new Set(view.bindings.protectedChapters.map(chapter => this.key(chapter)));
          const usage = await this.disk.readingStorageSummary(view.inventory, chapter => ({
            retained: chapter.sourceId === 'local' || retained.has(this.key(chapter)), inUse: protectedChapters.has(this.key(chapter)),
          }));
          if (!usage.classificationKnown || usage.cleanableBytes === undefined) throw new Error('DOWNLOAD_STORAGE_OWNERSHIP_UNAVAILABLE');
          const textImages = view.inventory.hostImageChapters.filter(chapter => chapter.sourceId !== 'local' && !retained.has(this.key(chapter)))
            .reduce((sum, chapter) => sum + chapter.contentBytes, 0);
          capacity = Math.max(0, capacity - Math.max(0, usage.automaticBytes - textImages));
        }
        const data = await this.cleanupCore(view, reason, policy.expiryDays, capacity);
        removed = this.sum(removed, data['removedContentBytes']);
        const chapters = this.chapters(data['removedChapters']);
        for (const chapter of chapters) await this.releaseFiles(view.inventory.files, chapter, view.current);
        if (typeof data['cleanupError'] === 'string') throw new Error(data['cleanupError'] as string);
        if (data['hasMore'] !== true || !view.current()) break;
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
    const path = this.settingsPath();
    let encoded: string;
    try { encoded = await fileIo.readText(path); }
    catch (error) {
      if ((error as BusinessError).code === 13900002) return undefined;
      throw error;
    }
    const journal = JSON.parse(encoded) as SettingsTextCleanupJournal | null;
    if (journal === null) return undefined;
    if (journal.version !== 2 || journal.scope !== 'text' ||
      !['pending', 'core_confirmed', 'host_completed', 'confirmed'].includes(journal.phase))
      throw new Error('TEXT_CACHE_CLEANUP_JOURNAL_INVALID');
    return journal;
  }

  cleanupSettingsText(evidence: ReaderWriteEvidence, current: () => boolean): Promise<SharedDownloadCleanupResult> {
    return this.serial(async (): Promise<SharedDownloadCleanupResult> => {
      const prior = await this.readSettingsTextCleanup();
      if (prior !== undefined && prior.phase !== 'confirmed') throw new Error('TEXT_CACHE_CLEANUP_RECONCILIATION_REQUIRED');
      const policy = await this.readPolicy();
      const accumulated: ReadingImageCleanupFile[] = [];
      const held = new Map<string, ReadingTextStorageChapter>();
      let removed = 0;
      let failure: string | undefined;
      for (;;) {
        const owned = this.runtime.captureDownloadStorageValidity?.();
        const view = await this.storageView((): boolean => current() && owned?.() !== false);
        if (!view.current()) {
          if (held.size === 0) throw new Error('TEXT_CACHE_CLEANUP_NOT_DISPATCHED');
          failure = CLEANUP_PARTIAL;
          break;
        }
        view.bindings.protectedChapters = this.unique(view.bindings.protectedChapters.concat(Array.from(held.values())));
        await this.writeSettings({ version: 2, scope: 'text', phase: 'pending' });
        let data: JsonObject;
        try { data = await this.cleanupCore(view, 'clear', policy.expiryDays, policy.capacityBytes, evidence); }
        catch (error) {
          if (evidence.confirmation() === 'unknown') throw new Error('TEXT_CACHE_CLEANUP_UNCONFIRMED');
          if (held.size === 0) { await this.writeSettings(prior); throw error; }
          failure = CLEANUP_PARTIAL;
          break;
        }
        evidence.confirmed();
        removed = this.sum(removed, data['removedContentBytes']);
        const chapters = this.chapters(data['removedChapters']).filter(chapter => !held.has(this.key(chapter)));
        const keys = new Set(chapters.map(chapter => this.key(chapter)));
        const files = view.inventory.files.filter(file => file.textOwner !== undefined && keys.has(this.key(file.textOwner)));
        accumulated.push(...files);
        chapters.forEach(chapter => held.set(this.key(chapter), chapter));
        const blocked = typeof data['cleanupError'] === 'string' || (data['hasMore'] === true && chapters.length === 0);
        const checkpoint: SettingsTextCleanupJournal = { version: 2, scope: 'text', phase: 'core_confirmed',
          removedContentBytes: removed, beforeTextFiles: accumulated.slice(), pendingHostChapters: chapters,
          cleanupError: blocked || data['hasMore'] === true ? CLEANUP_PARTIAL : undefined };
        this.acknowledged = checkpoint;
        await this.writeSettings(checkpoint);
        this.acknowledged = undefined;
        const processed = await this.finishSettingsFiles(checkpoint);
        failure = processed.cleanupError;
        if (blocked || data['hasMore'] !== true || !current()) break;
      }
      return this.confirmSettings(await this.receipt(accumulated, removed, failure));
    });
  }

  reconcileSettingsTextCleanup(current: () => boolean): Promise<SharedDownloadCleanupResult | undefined> {
    return this.serial(async (): Promise<SharedDownloadCleanupResult | undefined> => {
      if (!current()) return undefined;
      let journal = await this.readSettingsTextCleanup();
      if (journal === undefined || !current()) return undefined;
      if (journal.phase === 'confirmed') return journal.result;
      if (journal.phase === 'pending') throw new Error('TEXT_CACHE_CLEANUP_UNCONFIRMED');
      if (journal === this.acknowledged) { await this.writeSettings(journal); this.acknowledged = undefined; }
      if (journal.phase === 'core_confirmed') journal = await this.finishSettingsFiles(journal);
      if (journal.beforeTextFiles === undefined) throw new Error('TEXT_CACHE_CLEANUP_JOURNAL_INVALID');
      return this.confirmSettings(await this.receipt(journal.beforeTextFiles, this.bytes(journal.removedContentBytes), journal.cleanupError));
    });
  }

  private async finishSettingsFiles(journal: SettingsTextCleanupJournal): Promise<SettingsTextCleanupJournal> {
    if (journal.beforeTextFiles === undefined || journal.pendingHostChapters === undefined) throw new Error('TEXT_CACHE_CLEANUP_JOURNAL_INVALID');
    let error = journal.cleanupError;
    const view = await this.storageView(this.runtime.captureDownloadStorageValidity?.());
    const hold = new Set(view.bindings.protectedChapters.concat(view.bindings.retainedChapters).map(chapter => this.key(chapter)));
    for (const chapter of journal.pendingHostChapters) {
      if (hold.has(this.key(chapter)) || !await this.releaseFiles(journal.beforeTextFiles, chapter, view.current)) error = CLEANUP_PARTIAL;
    }
    journal.phase = 'host_completed';
    journal.pendingHostChapters = undefined;
    journal.cleanupError = error;
    await this.writeSettings(journal);
    return journal;
  }

  private async confirmSettings(result: SharedDownloadCleanupResult): Promise<SharedDownloadCleanupResult> {
    await this.writeSettings({ version: 2, scope: 'text', phase: 'confirmed', result });
    return result;
  }

  private settingsPath(): string {
    const context = this.runtime.getUIAbilityContext?.();
    if (context === undefined) throw new Error('TEXT_CACHE_CLEANUP_PERSISTENCE_UNAVAILABLE');
    return `${readerHostFilesDirectory(context.filesDir)}/reader-settings-text-cleanup-v2.json`;
  }

  private writeSettings(journal?: SettingsTextCleanupJournal): Promise<void> {
    const path = this.settingsPath();
    return replaceReaderAtomicSnapshot(path, path.slice(0, path.lastIndexOf('/')), JSON.stringify(journal ?? null));
  }

  private async storageView(current: () => boolean = (): boolean => true): Promise<StorageView> {
    const inventory = await this.disk.captureReadingStorageInventory();
    const retained = await this.completedQueue();
    const binding = await this.runtime.readDownloadStorageBindings();
    const active = inventory.hostImageChapters.filter(chapter => this.runtime.protectsDownloadStorageChapter?.(chapter) === true);
    const bindings: SharedDownloadStorageBindings = {
      retainedChapters: this.unique(binding.retainedChapters),
      protectedChapters: this.unique(binding.protectedChapters.concat(retained, inventory.protectedChapters, active)),
    };
    return { inventory, bindings, current };
  }

  private params(view: StorageView): JsonObject {
    const { retainedChapters, protectedChapters } = view.bindings;
    const host = view.inventory.hostImageChapters;
    if (Math.max(retainedChapters.length, protectedChapters.length, host.length) > 100000) throw new Error('DOWNLOAD_STORAGE_SCOPE_CAPACITY');
    return { retainedChapters, protectedChapters, hostImageChapters: host };
  }

  private async cleanupCore(view: StorageView, reason: Cleanup, expiryDays: number, capacityBytes: number,
    evidence?: ReaderWriteEvidence): Promise<JsonObject> {
    const canDispatch = (): boolean => view.current() && this.disk.isReadingStorageInventoryCurrent(view.inventory);
    const params = this.params(view);
    params['reason'] = reason;
    params['nowSeconds'] = Math.floor(Date.now() / 1000);
    params['ttlSeconds'] = expiryDays * 86400;
    params['capacityBytes'] = capacityBytes;
    if (evidence !== undefined) params['contentScope'] = 'text';
    try {
      const event = await this.runtime.request('cache.storage.cleanup', params, { timeoutMs: 30000, canDispatch, canContinue: canDispatch,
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
    current: () => boolean): Promise<boolean> {
    const selected = files.filter(file => file.textOwner !== undefined && this.key(file.textOwner) === this.key(chapter));
    if (selected.length === 0) return true;
    const guarded = (): boolean => current() && this.runtime.protectsDownloadStorageChapter?.(chapter) !== true;
    if (!guarded()) return false;
    await this.disk.clearChapter(chapter.sourceId, chapter.bookId, chapter.chapterIndex, selected, guarded);
    return true;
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

  private key(chapter: ReadingTextStorageChapter): string { return JSON.stringify([chapter.sourceId, chapter.bookId, chapter.chapterIndex]); }
  private unique(chapters: ReadingTextStorageChapter[]): ReadingTextStorageChapter[] {
    return Array.from(new Map(chapters.map(chapter => [this.key(chapter), chapter])).values());
  }
  private bytes(value: unknown): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('DOWNLOAD_STORAGE_MEASUREMENT_INVALID');
    return value;
  }
  private sum(first: unknown, second: unknown): number { return this.bytes(this.bytes(first) + this.bytes(second)); }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    this.writing += 1; this.revision += 1; this.measured = undefined;
    const work = this.tail.then(run);
    const done = (): void => { this.writing -= 1; this.revision += 1; this.measured = undefined; };
    this.tail = work.then(done, done);
    return work;
  }
}
