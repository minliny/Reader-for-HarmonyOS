import { hilog } from '@kit.PerformanceAnalysisKit';
import type { JsonObject, ReaderCoreResultEvent, ReaderCoreRuntime } from '@reader/core-harmony';
import { BookRequestNotDispatchedError, type BookRequestOptions } from './BookRequestScheduler';
import { coreAdmissionFailureSummary, httpResponseFailureSummary } from '../common/ErrorMessage';
import type { ReaderHostRegistry } from './ReaderHostRegistry';
import type { ReaderMangaProbeRegistry } from './ReaderMangaProbeRegistry';
import { readerRuleMutationEffects } from './ReaderRuleMutationEffects';
import type { ReaderRuntimeImageResources } from './ReaderRuntimeImageResources';
import type { ReadingEntryPreparation } from '../features/reading/application/ReadingEntryPreparation';
import { isSourceManagementMutation } from '../features/source/application/SourceReadPolicy';

const LOG_DOMAIN = 0x5244;

export interface ReaderDirectRequestPorts {
  readonly defaultTimeoutMs: number;
  readonly host: ReaderHostRegistry;
  readonly images: ReaderRuntimeImageResources;
  readonly mangaProbes: ReaderMangaProbeRegistry;
  readonly start: () => Promise<void>;
  readonly currentRuntime: () => ReaderCoreRuntime | undefined;
  readonly isReady: () => boolean;
  readonly readingEntryPreparations: () => ReadingEntryPreparation;
  readonly waitForDownloadStorageIdle: () => Promise<void>;
  readonly closeMangaPreparation: () => Promise<void>;
  readonly advancePreparationIntentEpoch: () => void;
  readonly wakeReadingPreparations: () => void;
  readonly notifySourceManagementChanged: () => void;
  readonly reconcileLibraryActivationFence?: (quarantineUnscopedOnRestore?: boolean) => Promise<void>;
}

/**
 * Executes direct Core RPC calls with preparation invalidation, download-storage
 * mutation fencing, source-check/manga-probe routing, and cache cleanup receipts.
 */
export class ReaderRuntimeDirectExecutor {
  private readonly ports: ReaderDirectRequestPorts;
  private reservationQuarantineDiagnosticLogged: boolean = false;

  constructor(ports: ReaderDirectRequestPorts) {
    this.ports = ports;
  }

  async execute(method: string, params: JsonObject = {}, options: BookRequestOptions = {}): Promise<ReaderCoreResultEvent> {
    const preparationEffect = readerRuleMutationEffects(method, params).method;
    const preparations = this.ports.readingEntryPreparations();
    let invalidatesPreparation = false;
    let dispatched = false;
    try {
      await this.ports.start();
      const runtime = this.ports.currentRuntime();
      if (runtime === undefined) {
        throw new Error('Reader Core runtime did not become ready');
      }
      if (method === 'chapter.content' || method === 'manga.chapter.get' || method === 'manga.entry.get' ||
        method === 'reading.entry.prepare') {
        await this.ports.waitForDownloadStorageIdle();
      }
      // Non-scheduled writes can wait on startup/preparation fences. Recheck
      // their captured authority at the last synchronous dispatch boundary
      // BEFORE mutating epochs, preparation fences, or live display sessions.
      if (!this.ports.isReady() ||
        options.canContinue?.() === false || options.canDispatch?.() === false) {
        throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
      }
      if (preparationEffect === 'cache.clear' || preparationEffect === 'bookshelf.remove' || preparationEffect === 'bookshelf.removeBatch' ||
        preparationEffect === 'source.delete' || preparationEffect === 'manga.sourceSwitch.commit' ||
        preparationEffect === 'manga.sourceSwitch.commit.v2' || preparationEffect === 'source.switch.begin' ||
        preparationEffect === 'source.switch.commit' || preparationEffect === 'source.switch.abort' ||
        preparationEffect === 'runtime.storage.apply' || preparationEffect === 'runtime.storage.restore' ||
        preparationEffect === 'runtime.storage.backup.restore' || preparationEffect === 'library.package.restore.apply') {
        this.ports.advancePreparationIntentEpoch();
      }
      invalidatesPreparation = preparations.beginRequest(method, params);
      // Content mutation revokes aliases before physical cache maintenance or
      // restore can wait for live display files. Ordinary progress stays valid.
      this.ports.images.retireInvalidDisplaySessions();
      if (preparationEffect === 'runtime.storage.apply' || preparationEffect === 'runtime.storage.restore' ||
        preparationEffect === 'runtime.storage.backup.restore' || preparationEffect === 'library.package.restore.apply') {
        // Content validity was invalidated synchronously upon dispatch admission.
        // Finish the old display and eviction owners before Core replaces
        // their tokens, then reconcile Host's pending physical removals.
        await this.ports.closeMangaPreparation();
        await this.ports.images.waitForIdle();
        dispatched = true;
        options.onDispatch?.();
        const result = await this.ports.images.storage.withMangaStorageRestore(() => runtime.request(method, params, {
          ...options, timeoutMs: options.timeoutMs ?? this.ports.defaultTimeoutMs,
        }));
        await this.ports.reconcileLibraryActivationFence?.(true);
        return result;
      }
      dispatched = true;
      options.onDispatch?.();
      const result = await this.dispatchToCore(runtime, method, params, options);
      if (method === 'cache.clear') {
        await this.applyCacheClearCleanup(params, result);
      }
      if (method === 'cache.storage.cleanup') {
        this.applyStorageCleanupInvalidation(preparations, result);
      }
      return result;
    } catch (error) {
      this.logRequestFailure(error, method);
      throw error;
    } finally {
      if (invalidatesPreparation) preparations.finishRequest(method, params);
      const effect = readerRuleMutationEffects(method, params);
      const effectMethod = effect.method;
      if (dispatched && (effectMethod === 'reading.progress.update' || effectMethod === 'bookshelf.add' || effectMethod === 'source.update' ||
        effectMethod === 'source.supply' || effectMethod === 'replace.persist' || effectMethod === 'replace.undo' ||
        effectMethod === 'reader.chinese-conversion.put')) {
        this.ports.wakeReadingPreparations();
      }
      if (dispatched && isSourceManagementMutation(effect.method, effect.params)) {
        this.ports.notifySourceManagementChanged();
      }
    }
  }

  private async dispatchToCore(
    runtime: ReaderCoreRuntime,
    method: string,
    params: JsonObject,
    options: BookRequestOptions,
  ): Promise<ReaderCoreResultEvent> {
    if (method === 'source.check.run' || method === 'source.check.ephemeral.run') {
      const requestId = runtime.send(method, params);
      const release = this.ports.host.registerSourceCheck(requestId, options.onSourceCheckStage);
      try {
        return await runtime.waitForResult(requestId, {
          ...options, timeoutMs: options.timeoutMs ?? this.ports.defaultTimeoutMs,
        });
      } finally {
        release();
      }
    }
    const probe = this.ports.mangaProbes.beginRequest(
      method,
      params,
      (): number => runtime.send(method, params),
      options,
      this.ports.defaultTimeoutMs,
    );
    if (probe !== undefined) {
      try {
        return await runtime.waitForResult(probe.requestId, probe.waitOptions());
      } finally {
        probe.settle();
      }
    }
    return await runtime.request(method, params, options.timeoutMs !== undefined ? options : {
      timeoutMs: this.ports.defaultTimeoutMs,
      pollMs: options.pollMs,
      hostRequest: options.hostRequest,
      shouldCancel: options.shouldCancel,
    });
  }

  private async applyCacheClearCleanup(params: JsonObject, result: ReaderCoreResultEvent): Promise<void> {
    if (result.data['scope'] !== params['scope']) {
      throw new Error('cache.clear did not confirm its requested scope');
    }
    const scope = params['scope'] === 'book' ? {
      sourceId: params['sourceId'] as string,
      bookId: params['bookId'] as string,
    } : undefined;
    // Core owns the logical grant and Host owns physical bytes. The Host
    // returns the actual post-unlink receipt so UI feedback uses the same
    // scope and physical-byte accounting as the cleanable preview.
    // A chapter ordinal is not global manga deletion authority. Exact
    // chapter-image handoff is owned by ReadingOfflineGateway below.
    const cleanup = params['scope'] === 'chapter' ? { deletedBytes: 0, deletedFiles: 0 } :
      await this.ports.images.storage.clearMangaRebuildableCache(scope);
    result.data['deletedBytes'] = cleanup.deletedBytes;
    result.data['deletedFiles'] = cleanup.deletedFiles;
  }

  private applyStorageCleanupInvalidation(preparations: ReadingEntryPreparation, result: ReaderCoreResultEvent): void {
    if (!Array.isArray(result.data['removedChapters'])) throw new Error('DOWNLOAD_STORAGE_SCOPE_UNAVAILABLE');
    const removed = result.data['removedChapters'].map(raw => {
      const chapter = raw as JsonObject;
      if (typeof chapter['sourceId'] !== 'string' || !(chapter['sourceId'] as string).trim() ||
        typeof chapter['bookId'] !== 'string' || !(chapter['bookId'] as string).trim() ||
        typeof chapter['chapterIndex'] !== 'number' || !Number.isSafeInteger(chapter['chapterIndex']) ||
        (chapter['chapterIndex'] as number) < 0) {
        throw new Error('DOWNLOAD_STORAGE_SCOPE_INVALID');
      }
      return {
        sourceId: chapter['sourceId'] as string,
        bookId: chapter['bookId'] as string,
        chapterIndex: chapter['chapterIndex'] as number,
      };
    });
    // Exact optional-entry cache invalidation must not revoke another
    // protected chapter's display/download resource epoch in the book.
    preparations.invalidateCachedChapters(removed);
  }

  private logRequestFailure(error: unknown, method: string): void {
    const admissionFailure = coreAdmissionFailureSummary(error, method);
    if (admissionFailure !== undefined) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'Core command not admitted: %{public}s', admissionFailure);
    }
    if (!this.reservationQuarantineDiagnosticLogged && admissionFailure?.endsWith(
      ' code=BUSY reason=runtime result reservation contract failed; drain and recreate') === true) {
      this.reservationQuarantineDiagnosticLogged = true;
      try {
        // SDK owns this bounded, literal-method-only metadata. Never log
        // params, returned data, native wire strings or retry a possible write.
        hilog.warn(LOG_DOMAIN, 'Reader', 'Core reservation quarantine terminals: %{public}s',
          JSON.stringify(this.ports.currentRuntime()?.recentTerminalMetadata ?? []));
      } catch (_) { /* Diagnostics must preserve the original admission error. */ }
    }
    const responseFailure = httpResponseFailureSummary(error);
    if (responseFailure !== undefined) {
      // This helper admits only stage, hostname and status; URL paths,
      // credentials, query strings and response bodies never reach this log.
      hilog.warn(LOG_DOMAIN, 'Reader', 'Source response rejected: %{public}s', responseFailure);
    }
  }
}
