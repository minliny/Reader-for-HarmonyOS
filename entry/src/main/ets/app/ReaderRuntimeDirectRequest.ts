import { hilog } from '@kit.PerformanceAnalysisKit';
import { isReaderCoreTransactionPendingError, ReaderCoreRequestError, type JsonObject, type ReaderCoreResultEvent, type ReaderCoreRuntime } from '@reader/core-harmony';
import { BookRequestNotDispatchedError, type BookRequestOptions } from './BookRequestScheduler';
import { readerCoreRequestTimeoutMs } from './ReaderCoreRequestTimeout';
import { coreAdmissionFailureSummary, errorMessageOf, httpResponseFailureSummary } from '../common/ErrorMessage';
import type { ReaderHostRegistry } from './ReaderHostRegistry';
import type { ReaderMangaProbeRegistry } from './ReaderMangaProbeRegistry';
import { readerRuleMutationEffects } from './ReaderRuleMutationEffects';
import type { ReaderRuntimeImageResources } from './ReaderRuntimeImageResources';
import type { ReadingEntryPreparation } from '../features/reading/application/ReadingEntryPreparation';
import { refreshesSourceManagementAfterRequest } from '../features/source/application/SourceReadPolicy';

const LOG_DOMAIN = 0x5244;

export interface ReaderDirectRequestPorts {
  readonly host: ReaderHostRegistry;
  readonly images: ReaderRuntimeImageResources;
  readonly mangaProbes: ReaderMangaProbeRegistry;
  readonly start: () => Promise<void>;
  readonly currentRuntime: () => ReaderCoreRuntime | undefined;
  readonly isReady: (method: string, params: JsonObject) => boolean;
  readonly readingEntryPreparations: () => ReadingEntryPreparation;
  readonly waitForDownloadStorageIdle: () => Promise<void>;
  readonly closeMangaPreparation: () => Promise<void>;
  readonly advancePreparationIntentEpoch: () => void;
  readonly wakeReadingPreparations: () => void;
  readonly notifySourceManagementChanged: () => void;
  readonly withLibraryReplacement: (work: (confirm: () => Promise<void>, current: () => boolean) => Promise<ReaderCoreResultEvent>,
    originalLibraryIsSafe: () => boolean) => Promise<ReaderCoreResultEvent>;
}

/**
 * Executes direct Core RPC calls with source-check and manga-probe routing,
 * library replacement, and cache cleanup receipts.
 */
export class ReaderRuntimeDirectExecutor {
  private readonly ports: ReaderDirectRequestPorts;
  private reservationQuarantineDiagnosticLogged: boolean = false;

  constructor(ports: ReaderDirectRequestPorts) {
    this.ports = ports;
  }

  async execute(method: string, params: JsonObject = {}, requestOptions: BookRequestOptions = {}): Promise<ReaderCoreResultEvent> {
    const shouldCancel = requestOptions.shouldCancel ??
      (requestOptions.canContinue === undefined ? undefined : (): boolean => requestOptions.canContinue?.() === false);
    const options: BookRequestOptions = {
      ...requestOptions,
      shouldCancel,
      timeoutMs: requestOptions.timeoutMs ?? readerCoreRequestTimeoutMs(method),
    };
    const effect = readerRuleMutationEffects(method, params);
    const preparationEffect = effect.method;
    const replacesLibrary = preparationEffect === 'runtime.storage.apply' || preparationEffect === 'runtime.storage.restore';
    const preparations = this.ports.readingEntryPreparations();
    let dispatched = false;
    let historicalReplay = false;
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
      const canDispatch = (): boolean => this.ports.isReady(method, params) &&
        options.shouldCancel?.() !== true && options.canContinue?.() !== false && options.canDispatch?.() !== false;
      if (!canDispatch()) throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
      if (preparationEffect === 'cache.clear' || preparationEffect === 'bookshelf.remove' || preparationEffect === 'bookshelf.removeBatch' ||
        preparationEffect === 'source.delete' || preparationEffect === 'manga.sourceSwitch.commit' ||
        preparationEffect === 'manga.sourceSwitch.commit.v2' || preparationEffect === 'source.switch.begin' ||
        preparationEffect === 'source.switch.commit' || preparationEffect === 'source.switch.abort' || replacesLibrary) {
        this.ports.advancePreparationIntentEpoch();
      }
      if (replacesLibrary) {
        let rejectedBeforeExecution = false;
        const observeReplacement = (): void => {
          preparations.observeCoreChange(preparationEffect, effect.params, {});
          this.ports.images.retireInvalidDisplaySessions();
        };
        return await this.ports.withLibraryReplacement(async (confirm: () => Promise<void>, current: () => boolean): Promise<ReaderCoreResultEvent> => {
          let reconciliationFailure: Error | undefined;
          await this.ports.closeMangaPreparation();
          await this.ports.images.waitForIdle();
          return this.ports.images.storage.withMangaStorageRestore(async (): Promise<ReaderCoreResultEvent> => {
            if (!current() || this.ports.currentRuntime() !== runtime || !canDispatch())
              throw new BookRequestNotDispatchedError('Reader library replacement was not dispatched');
            options.onDispatch?.();
            dispatched = true;
            let result: ReaderCoreResultEvent;
            try {
              result = await runtime.request(method, params, options);
            } catch (error) {
              if (error instanceof ReaderCoreRequestError && error.event.error.details?.['committed'] === true) {
                observeReplacement();
                try { await confirm(); }
                catch (reconciliationError) { this.logRequestFailure(reconciliationError, method); }
              } else {
                const code = (error as { code?: string } | undefined)?.code;
                const nativeRefused = error instanceof Error && (code === 'BUSY' || code === 'RESOURCE_EXHAUSTED') &&
                  /^Reader-Core command was not admitted(?:: |$)/.test(error.message);
                rejectedBeforeExecution = error instanceof BookRequestNotDispatchedError || isReaderCoreTransactionPendingError(error) ||
                  nativeRefused ||
                  (error instanceof ReaderCoreRequestError && (error.event.error.code === 'BUSY' ||
                    // Legacy storage can reject after a tentative replacement and rotate its writer on compensation.
                    (error.event.error.code === 'INVALID_PARAMS' && (method === 'runtime.storage.backup.restore' ||
                      method === 'library.package.restore.apply' || error.message === `invalid params for ${method}` ||
                      (method === 'runtime.storage.apply' && error.message === 'runtime.storage.apply payload checksum does not match manifest')))));
              }
              throw error as Error;
            }
            if (method === 'library.package.restore.apply') {
              const receipt = result.data;
              const operationId = params['operationId'], sha = params['packageSha256'];
              if (typeof operationId !== 'string' || operationId.trim() === '' || receipt['operationId'] !== operationId ||
                typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha) || receipt['packageSha256'] !== sha ||
                (receipt['status'] !== 'committedCurrent' && receipt['status'] !== 'committedHistorical')) {
                throw new Error('Library restore receipt is unconfirmed');
              }
              if (receipt['status'] === 'committedHistorical') {
                historicalReplay = true;
                return result;
              }
            }
            observeReplacement();
            try { await confirm(); }
            catch (error) { reconciliationFailure = error as Error; throw reconciliationFailure; }
            return result;
          }).catch((error: Error): never => { throw reconciliationFailure ?? error; });
        }, (): boolean => !dispatched || rejectedBeforeExecution || historicalReplay);
      }
      options.onDispatch?.();
      if (!canDispatch()) throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
      dispatched = true;
      const result = await this.dispatchToCore(runtime, method, params, options);
      const mutationRejected = (method === 'rules.mutation.apply' || method === 'bookshelf.management.mutation.apply') &&
        result.data['outcome'] === 'rejected';
      if (!mutationRejected && preparations.observeCoreChange(preparationEffect, effect.params, result.data)) {
        this.ports.images.retireInvalidDisplaySessions();
      }
      const imageOwnerHasReceipt = (params['scope'] === 'book' || params['scope'] === 'chapter') &&
        typeof params['operationId'] === 'string' && typeof params['sequence'] === 'number';
      if (method === 'cache.clear' && !imageOwnerHasReceipt) {
        await this.applyCacheClearCleanup(params, result);
      }
      if (method === 'cache.storage.cleanup') {
        this.applyStorageCleanupInvalidation(preparations, result);
      }
      return result;
    } catch (error) {
      this.logRequestFailure(error, method);
      if (!dispatched && options.onCoreAccepted !== undefined && !(error instanceof BookRequestNotDispatchedError)) {
        throw new BookRequestNotDispatchedError(errorMessageOf(error));
      }
      throw error;
    } finally {
      if (dispatched && (preparationEffect === 'reading.progress.update' || preparationEffect === 'bookshelf.add' ||
        preparationEffect === 'source.update' || preparationEffect === 'source.update.batch' ||
        preparationEffect === 'source.supply' || preparationEffect === 'replace.persist' ||
        preparationEffect === 'replace.undo' || preparationEffect === 'reader.chinese-conversion.put')) {
        this.ports.wakeReadingPreparations();
      }
      if (dispatched && !historicalReplay && refreshesSourceManagementAfterRequest(effect.method)) {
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
    const send = (): number => {
      if (options.canDispatch?.() === false || options.shouldCancel?.() === true)
        throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
      return runtime.send(method, params);
    };
    if (method === 'source.check.run' || method === 'source.check.ephemeral.run') {
      const requestId = send();
      const release = this.ports.host.registerSourceCheck(requestId, options.onSourceCheckStage);
      try {
        return await runtime.waitForResult(requestId, options);
      } finally {
        release();
      }
    }
    const probe = this.ports.mangaProbes.beginRequest(
      method,
      params,
      send,
      options,
    );
    if (probe !== undefined) {
      options.onCoreAccepted?.(probe.requestId);
      try {
        return await runtime.waitForResult(probe.requestId, probe.waitOptions());
      } finally {
        probe.settle();
      }
    }
    if (options.onCoreAccepted !== undefined) {
      let requestId: number;
      try { requestId = send(); }
      catch (error) {
        const failure = error as Error & { code?: string };
        if ((failure.code === 'BUSY' || failure.code === 'RESOURCE_EXHAUSTED') &&
          failure.message.startsWith('Reader-Core command was not admitted')) {
          throw new BookRequestNotDispatchedError(failure.message);
        }
        throw failure;
      }
      options.onCoreAccepted(requestId);
      return runtime.waitForResult(requestId, options);
    }
    return await runtime.request(method, params, options);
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
      // Only the recognized operation stage and numeric status reach this log.
      hilog.warn(LOG_DOMAIN, 'Reader', 'Source response rejected: %{public}s', responseFailure);
    }
  }
}
