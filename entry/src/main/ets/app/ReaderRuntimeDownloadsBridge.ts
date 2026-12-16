import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from './ReaderCoreGatewayTypes';
import type { BookRequestOptions } from './BookRequestScheduler';
import type { ReaderWriteEvidence } from './ReaderWriteEvidence';
import { registerLibraryActivationCacheReset } from './ReaderLibraryActivationRegistry';
import { SharedDownloadCoordinator } from '../features/downloads/application/SharedDownloadCoordinator';
import {
  SharedDownloadStorageGateway,
  type SettingsTextCleanupJournal,
  type SharedDownloadCleanupResult,
  type SharedDownloadStorageBindings,
} from '../features/downloads/application/SharedDownloadStorageGateway';
import type { ReadingImageDiskCache, ReadingTextStorageChapter } from '../platform/reading-resources/ReadingImageDiskCache';
import type { ReadingDownloadRuntimePort } from '../common/reading/ReadingFlowTypes';
import { readerForegroundWork } from '../common/ReaderForegroundWork';

export interface ReaderRuntimeDownloadsPorts {
  readonly runtime: ReadingDownloadRuntimePort;
  readonly shelf: (current: () => boolean, background: boolean) => Promise<ShelfBook[]>;
  readonly storage: () => ReadingImageDiskCache;
  readonly isCurrentReady: () => boolean;
  readonly request: (method: string, params?: JsonObject, options?: BookRequestOptions) => Promise<ReaderCoreResultEvent>;
}

/**
 * Owns the runtime's lazy SharedDownloadCoordinator, SharedDownloadStorageGateway,
 * and active reading-protection bindings.
 */
export class ReaderRuntimeDownloadsBridge {
  private readonly ports: ReaderRuntimeDownloadsPorts;
  private downloadCoordinator: SharedDownloadCoordinator | undefined;
  private downloadStorageGateway: SharedDownloadStorageGateway | undefined;
  private downloadReadingProtection: { sourceId: string; bookId: string; chapterIndex?: number } | undefined;
  private downloadProtectionRevision: number = 0;
  private unregisterActivationReset: (() => void) | undefined;
  private unregisterForegroundObserve: (() => void) | undefined;
  private automaticMaintenanceTimer: number = -1;
  private maintenanceGeneration: number = 0;

  constructor(ports: ReaderRuntimeDownloadsPorts) {
    this.ports = ports;
    this.unregisterActivationReset = registerLibraryActivationCacheReset((): void => {
      this.downloadReadingProtection = undefined;
      this.downloadProtectionRevision += 1;
      this.stopScheduledMaintenance();
    }, ports.runtime);
    const foreground = readerForegroundWork(ports.runtime);
    this.unregisterForegroundObserve = foreground.observe((): void => {
      if (!foreground.isForeground()) this.stopScheduledMaintenance();
    });
    foreground.onClose((): void => {
      this.stopScheduledMaintenance();
    });
  }

  currentStorageGateway(): SharedDownloadStorageGateway | undefined {
    return this.downloadStorageGateway;
  }

  getDownloadCoordinator(): SharedDownloadCoordinator {
    if (this.downloadCoordinator === undefined) {
      this.downloadCoordinator = new SharedDownloadCoordinator(
        this.ports.runtime,
        (): boolean => this.ports.isCurrentReady(),
        this.ports.shelf,
      );
    }
    return this.downloadCoordinator;
  }

  getDownloadStorageGateway(): SharedDownloadStorageGateway {
    if (this.downloadStorageGateway === undefined) {
      this.downloadStorageGateway = new SharedDownloadStorageGateway(
        this.ports.runtime,
        this.ports.storage(),
        this,
      );
    }
    return this.downloadStorageGateway;
  }

  waitForDownloadStorageIdle(): Promise<void> {
    return this.downloadStorageGateway?.waitForActiveMutation() ?? Promise.resolve();
  }

  closeCoordinator(): Promise<void> {
    this.unregisterActivationReset?.();
    this.unregisterActivationReset = undefined;
    this.unregisterForegroundObserve?.();
    this.unregisterForegroundObserve = undefined;
    this.stopScheduledMaintenance();
    return this.downloadCoordinator?.close() ?? Promise.resolve();
  }

  async recoverAfterStartup(current: () => boolean, onCleanupError: (error: Error) => void): Promise<void> {
    const generation = this.maintenanceGeneration;
    const foreground = readerForegroundWork(this.ports.runtime);
    const gateway = this.getDownloadStorageGateway();
    await gateway.restoreLegacyProtection();
    await gateway.reconcilePendingCleanup(current).catch(onCleanupError);
    await this.getDownloadCoordinator().restore();
    if (!current() || generation !== this.maintenanceGeneration || !foreground.isForeground()) return;
    if (this.automaticMaintenanceTimer !== -1) clearTimeout(this.automaticMaintenanceTimer);
    this.automaticMaintenanceTimer = setTimeout((): void => {
      this.automaticMaintenanceTimer = -1;
      if (!current() || generation !== this.maintenanceGeneration || !foreground.isForeground()) return;
      void gateway.maintainAutomaticStorage().catch(onCleanupError);
    }, 15_000);
  }

  stopScheduledMaintenance(): void {
    this.maintenanceGeneration += 1;
    if (this.automaticMaintenanceTimer !== -1) clearTimeout(this.automaticMaintenanceTimer);
    this.automaticMaintenanceTimer = -1;
  }

  releaseLegacyDownloadProtection(sourceId: string, bookId: string, chapterIndexes?: number[]): Promise<void> {
    return this.getDownloadStorageGateway().confirmExplicitDeletion(sourceId, bookId, chapterIndexes);
  }

  setDownloadReadingProtection(sourceId?: string, bookId?: string, chapterIndex?: number): void {
    if (!this.ports.isCurrentReady()) return;
    if (chapterIndex !== undefined && (!Number.isSafeInteger(chapterIndex) || chapterIndex < 0)) {
      throw new Error('DOWNLOAD_READING_PROTECTION_INVALID');
    }
    const normalizedSource = sourceId === undefined ? undefined : sourceId.trim();
    const normalizedBook = bookId === undefined ? undefined : bookId.trim();
    if ((sourceId !== undefined && normalizedSource === '') ||
      (bookId !== undefined && normalizedBook === '')) {
      throw new Error('DOWNLOAD_READING_PROTECTION_INVALID');
    }
    const previous = this.downloadReadingProtection;
    if (previous?.sourceId === normalizedSource && previous?.bookId === normalizedBook &&
      previous?.chapterIndex === chapterIndex) {
      return;
    }
    this.downloadReadingProtection = normalizedSource === undefined || normalizedBook === undefined
      ? undefined
      : { sourceId: normalizedSource, bookId: normalizedBook, chapterIndex };
    this.downloadProtectionRevision += 1;
  }

  captureDownloadStorageValidity(): () => boolean {
    const revision = this.downloadProtectionRevision;
    const coordinator = this.getDownloadCoordinator();
    const signature = (): string => coordinator.ownershipSignature();
    const before = signature();
    return (): boolean => this.ports.isCurrentReady() &&
      revision === this.downloadProtectionRevision && before === signature();
  }

  protectsDownloadStorageChapter(chapter: ReadingTextStorageChapter): boolean {
    const reading = this.downloadReadingProtection;
    return reading !== undefined && reading.sourceId === chapter.sourceId && reading.bookId === chapter.bookId &&
      (reading.chapterIndex === undefined || reading.chapterIndex === chapter.chapterIndex);
  }

  async readDownloadStorageBindings(): Promise<SharedDownloadStorageBindings> {
    const coordinator = this.getDownloadCoordinator();
    const { retainedChapters, protectedChapters } = await coordinator.captureProtectionFacts();
    const reading = this.downloadReadingProtection;
    if (reading !== undefined) {
      if (reading.chapterIndex !== undefined) {
        protectedChapters.push({
          sourceId: reading.sourceId,
          bookId: reading.bookId,
          chapterIndex: reading.chapterIndex,
        });
      } else {
        const data = (await this.ports.request('cache.book.status', {
          sourceId: reading.sourceId,
          bookId: reading.bookId,
          includeGlobalStats: false,
          includeChapterStates: true,
        })).data;
        if (data['sourceId'] !== reading.sourceId || data['bookId'] !== reading.bookId || !Array.isArray(data['chapters'])) {
          throw new Error('DOWNLOAD_READING_PROTECTION_UNAVAILABLE');
        }
        for (const raw of data['chapters']) {
          const index = (raw as JsonObject)['chapterIndex'];
          if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) {
            throw new Error('DOWNLOAD_READING_PROTECTION_UNAVAILABLE');
          }
          protectedChapters.push({ sourceId: reading.sourceId, bookId: reading.bookId, chapterIndex: index });
        }
      }
    }
    return { retainedChapters, protectedChapters };
  }

  async clearRebuildableCachesForVerification(): Promise<{
    ordinaryBytes: number;
    derivedDisplayFiles: number;
    removedContentBytes: number;
    deletedBytes: number;
    deletedFiles: number;
  }> {
    if (!this.ports.isCurrentReady()) throw new Error('READER_RUNTIME_NOT_READY');
    const cleanup = await this.getDownloadStorageGateway().cleanup();
    if (cleanup.cleanupError !== undefined) throw new Error(cleanup.cleanupError);
    return {
      ordinaryBytes: cleanup.automaticBytes ?? 0,
      derivedDisplayFiles: cleanup.deletedFiles,
      removedContentBytes: cleanup.removedContentBytes,
      deletedBytes: cleanup.deletedBytes,
      deletedFiles: cleanup.deletedFiles,
    };
  }

  clearTextRebuildableCache(evidence: ReaderWriteEvidence, current: () => boolean): Promise<SharedDownloadCleanupResult> {
    if (!this.ports.isCurrentReady()) throw new Error('READER_RUNTIME_NOT_READY');
    return this.getDownloadStorageGateway().cleanupSettingsText(evidence, current);
  }

  readSettingsTextCleanup(): Promise<SettingsTextCleanupJournal | undefined> {
    if (!this.ports.isCurrentReady()) throw new Error('READER_RUNTIME_NOT_READY');
    return this.getDownloadStorageGateway().readSettingsTextCleanup();
  }

  reconcileSettingsTextCleanup(current: () => boolean, continuePending?: boolean): Promise<SharedDownloadCleanupResult | undefined> {
    if (!this.ports.isCurrentReady()) throw new Error('READER_RUNTIME_NOT_READY');
    return this.getDownloadStorageGateway().reconcileSettingsTextCleanup(current, continuePending);
  }

}
