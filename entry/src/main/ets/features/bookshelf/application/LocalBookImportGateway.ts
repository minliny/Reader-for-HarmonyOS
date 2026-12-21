import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import { ReaderCoreGateway, type ShelfBookUpsert } from '../../../app/ReaderCoreGateway';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import fileIo from '@ohos.file.fs';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../../common/ErrorMessage';
import {
  BOOKSHELF_DROP_FILE_LIMIT, classifyImportTransactionQueryResponse, clearLocalBookRematerializeFailureMessage,
  extractLocalBookSha256, LOCAL_REMATERIALIZE_MIGRATION_MESSAGE, localBookRematerializeFailureMessage,
  LocalBookSelectionFailure, localImportFailure, recordLocalBookRematerializeFailureMessage,
  verifyLocalBookOriginalReclaimable, type LocalImportBatch, type LocalImportItem,
} from '../../../common/LocalBookImportContracts';
import { readerCoreRequestTimeoutMs } from '../../../app/ReaderCoreRequestTimeout';
import type { LocalBookAssetCommit, LocalBookPreparation } from '../../../app/ReaderHostRegistry';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReadingSessionGateway } from '../../reading/application/ReadingSessionGateway';
import { isLocalBookPositionMigrationRequiredError } from '../../../common/reading/RemoteContentAdmission';
import { uniformTypeDescriptor, type unifiedDataChannel, type uniformDataStruct } from '@kit.ArkData';
export type { LocalImportBatch, LocalImportItem };
export interface PendingLocalImportTarget {
  bookId: string;
  existedBeforeImport: boolean;
  existedBeforeImportUnknown?: boolean;
  transactionId?: string;
}

const DOMAIN = 0x5244;

async function sniffLocalBookExtension(filePath: string): Promise<string> {
  const fallback = filePath.toLowerCase().endsWith('.epub') ? '.epub' : '.txt';
  let file: fileIo.File | undefined;
  try {
    file = await fileIo.open(filePath, fileIo.OpenMode.READ_ONLY);
    const buffer = new ArrayBuffer(68);
    const read = await fileIo.read(file.fd, buffer, { offset: 0, length: 68 });
    if (typeof read !== 'number' || read < 4) return fallback;
    const bytes = new Uint8Array(buffer, 0, read);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      return '.epub';
    }
    if (read >= 68) {
      let tag = '';
      for (let i = 60; i < 68; i += 1) tag += String.fromCharCode(bytes[i]);
      if (tag === 'BOOKMOBI' || tag === 'TEXtREAd') return '.mobi';
    }
    return fallback;
  } catch (_) {
    // Missing files or stubbed filesystems fall back to path extension sniffing.
    return fallback;
  } finally {
    if (file !== undefined) {
      try { await fileIo.close(file); } catch (_) { /* Close best-effort after header sniff. */ }
    }
  }
}

/**
 * Page-facing local-import boundary. It owns the Core command envelope and
 * turns a Host selection into plain import state; ArkUI never sees URIs,
 * file paths, rollback tokens, or Core result envelopes.
 */
export interface LocalImportReconcileResult {
  confirmation: 'confirmed' | 'undispatched' | 'unknown';
  unresolvedTargets: PendingLocalImportTarget[];
}

interface RetainedBookRecovery {
  activation: () => boolean;
  task: Promise<boolean>;
}

interface OwnerImportState {
  rematerializeInFlight: Map<string, RetainedBookRecovery>;
  pendingRollbackTokens: Map<string, JsonObject>;
}

export class LocalBookImportGateway {
  private static readonly ownerStates = new WeakMap<ReaderRuntimeOwner, OwnerImportState>();
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private readonly bookshelf: ReaderCoreGateway;
  private transactionSequence: number = 0;

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtimeOwner = runtimeOwner;
    this.bookshelf = new ReaderCoreGateway(runtimeOwner);
  }

  private ownerState(): OwnerImportState {
    let state = LocalBookImportGateway.ownerStates.get(this.runtimeOwner);
    if (state === undefined) {
      state = {
        rematerializeInFlight: new Map<string, RetainedBookRecovery>(),
        pendingRollbackTokens: new Map<string, JsonObject>(),
      };
      LocalBookImportGateway.ownerStates.set(this.runtimeOwner, state);
      const current = state;
      registerLibraryActivationCacheReset((): void => {
        current.rematerializeInFlight.clear();
        current.pendingRollbackTokens.clear();
      }, this.runtimeOwner);
    }
    return state;
  }

  private rollbackTokenMap(): Map<string, JsonObject> {
    return this.ownerState().pendingRollbackTokens;
  }

  allocateTransactionId(bookId: string): string {
    this.transactionSequence += 1;
    return `local-import-${Date.now()}-${this.transactionSequence}-${bookId}`;
  }

  async selectLocalBookInputs(canOpenPicker: () => boolean): Promise<LocalBookPreparation[]> {
    return this.runtimeOwner.localBooks.selectLocalBookInputs(canOpenPicker);
  }

  async selectLocalBookUris(canOpenPicker: () => boolean): Promise<string[] | undefined> {
    return this.runtimeOwner.localBooks.selectLocalBookUris(canOpenPicker);
  }

  async stageSelectedLocalBookBatch(uris: string[], isCurrent: () => boolean,
    onPrepared?: (completed: number) => void): Promise<LocalBookPreparation[]> {
    const selections: LocalBookPreparation[] = [];
    try {
      for (const uri of uris) {
        if (!isCurrent()) break;
        selections.push(await this.runtimeOwner.localBooks.stageSelectedLocalBookUri(uri));
        onPrepared?.(selections.length);
      }
      return selections;
    } catch (error) {
      await this.releaseUnusedSelections(selections);
      throw error;
    }
  }

  async prepareDroppedBookInputs(uris: string[], isCurrent: () => boolean,
    onPrepared?: (completed: number) => void): Promise<LocalBookPreparation[]> {
    if (uris.length > BOOKSHELF_DROP_FILE_LIMIT) throw new LocalBookSelectionFailure('selectionLimit');
    const selections: LocalBookPreparation[] = [];
    try {
      for (const uri of uris) {
        if (!isCurrent()) break;
        // Admission follows the unified L0 format list enforced by prepareSystemLocalBookInput.
        selections.push(await this.runtimeOwner.localBooks.prepareSystemLocalBookInput(uri));
        onPrepared?.(selections.length);
      }
      return selections;
    } catch (error) {
      await this.releaseUnusedSelections(selections);
      throw error;
    }
  }

  async releaseUnusedSelections(selections: LocalBookPreparation[]): Promise<void> {
    for (const selection of selections) {
      if (selection.state !== 'failed') await this.runtimeOwner.localBooks.discardLocalBookInput(selection.input);
    }
  }

  importPreparedSelections(selections: LocalBookPreparation[], onDispatched?: () => void,
    preserveExisting: boolean = false, onProgress?: (completed: number, total: number) => void,
    onTransactionId?: (bookId: string, transactionId: string) => void | Promise<void>): Promise<LocalImportBatch> {
    return readerForegroundWork(this.runtimeOwner).trackLocal(async (): Promise<LocalImportBatch> => {
      if (selections.length === 0) {
        return { state: 'cancelled', imported: 0, failed: 0, items: [] };
      }
      const items: LocalImportItem[] = [];
      let imported = 0;
      let reservedFinalizeCount = 0;
      const total = selections.length;
      onProgress?.(0, total);
      for (const selection of selections) {
        const item = await this.importPreparedSelection(
          selection, onDispatched, preserveExisting, onTransactionId, reservedFinalizeCount);
        items.push(item);
        if (item.state === 'success') {
          imported += 1;
        } else if (item.failure?.code === 'recoveryPending') {
          reservedFinalizeCount += 1;
        }
        onProgress?.(items.length, total);
      }
      return { state: 'completed', imported, failed: items.length - imported, items };
    });
  }

  private async importPreparedSelection(selection: LocalBookPreparation, onDispatched: (() => void) | undefined,
    preserveExisting: boolean,
    onTransactionId?: (bookId: string, transactionId: string) => void | Promise<void>,
    reservedFinalizeCount: number = 0): Promise<LocalImportItem> {
    if (selection.state === 'failed') {
      return { fileName: selection.fileName, state: 'failed', failure: selection.failure ?? localImportFailure('read') };
    }

    let rollbackToken: JsonObject | undefined = undefined;
    let assetCommit: LocalBookAssetCommit | undefined = undefined;
    let persistenceStarted = false;
    let commitStarted = false;
    let shelfAddStarted = false;
    let transactionId: string | undefined = undefined;
    try {
      const input = selection.input;
      if (preserveExisting && await this.readableOriginal(input.bookId)) {
        commitStarted = true;
        assetCommit = await this.runtimeOwner.localBooks.commitLocalBookInput(input);
        return { fileName: input.fileName, state: 'success', disposition: 'existing' };
      }
      const parsed = await this.parse(input.bookId, input.stagedPath, input.fileName);
      await this.runtimeOwner.localBooks.assertLocalBookImportReady?.(input, reservedFinalizeCount);
      transactionId = this.allocateTransactionId(input.bookId);
      // Persist transactionId before dispatching import.persist (SPEC_2 §4.2).
      if (onTransactionId !== undefined) {
        await onTransactionId(input.bookId, transactionId);
      }
      persistenceStarted = true;
      onDispatched?.();
      const persisted = await this.persist(input.bookId, parsed, undefined, transactionId);
      rollbackToken = this.requiredObject(persisted.data, 'rollbackToken');
      const shelfParams = this.shelfAddParams(persisted);
      commitStarted = true;
      assetCommit = await this.runtimeOwner.localBooks.commitLocalBookInput(selection.input);
      shelfAddStarted = true;
      // Reuse the existing full composite-key ACK decoder.
      const added = await this.bookshelf.upsertBook(shelfParams);
      const finalized = await this.finalizeCommittedImport(rollbackToken);
      if (finalized && transactionId !== undefined) {
        this.rollbackTokenMap().delete(transactionId);
      }
      return { fileName: input.fileName, state: 'success',
        disposition: added.created === undefined ? undefined : added.created ? 'created' : 'existing',
        cleanupDeferred: !finalized || undefined };
    } catch (error) {
      const message = errorMessageOf(error);
      // Lost admission, commit or add replies leave the source bytes and journal owned by Core recovery.
      const commitUnresolved = commitStarted && assetCommit === undefined;
      let recoveryPending = commitUnresolved ||
        (((persistenceStarted && rollbackToken === undefined) || shelfAddStarted) &&
          !this.isDeterministicCoreRejection(error));
      if (recoveryPending && rollbackToken !== undefined && transactionId !== undefined) {
        // Retain rollbackToken in owner-scoped memory so reconcilePendingImportDetailed can settle it.
        this.rollbackTokenMap().set(transactionId, rollbackToken);
      }
      if (recoveryPending && assetCommit === undefined) {
        this.runtimeOwner.localBooks.releaseActiveLocalBookStage(selection.input);
      } else if (!recoveryPending) {
        try {
          if (rollbackToken !== undefined) await this.runtimeOwner.request('import.rollback', { rollbackToken });
          if (transactionId !== undefined) this.rollbackTokenMap().delete(transactionId);
          if (assetCommit === undefined) await this.runtimeOwner.localBooks.discardLocalBookInput(selection.input);
          else {
            const committedBookId = assetCommit.bookId;
            await this.runtimeOwner.localBooks.rollbackLocalBookAsset(assetCommit, async (): Promise<boolean> => {
              const verdict = await verifyLocalBookOriginalReclaimable(
                this.runtimeOwner,
                committedBookId,
                undefined,
                { timeoutMs: readerCoreRequestTimeoutMs('local_book.original.reclaim.verify') },
              );
              if (!verdict.reclaimable) {
                if (verdict.reason === 'blocked_by_references' || verdict.reason === 'not_reclaimable') {
                  return false;
                }
                throw new Error(`LOCAL_BOOK_RECLAIM_VERIFY_UNAVAILABLE:${verdict.reason}`);
              }
              return true;
            });
          }
        } catch (rollbackError) {
          hilog.warn(DOMAIN, 'Reader', 'Local import rollback failed: %{private}s', errorMessageOf(rollbackError));
          recoveryPending = true;
          if (assetCommit === undefined) {
            this.runtimeOwner.localBooks.releaseActiveLocalBookStage(selection.input);
          }
        }
      }
      hilog.error(DOMAIN, 'Reader', 'Local import failed: %{private}s', localImportFailure(message).code);
      return { fileName: selection.input.fileName, state: 'failed', failure: localImportFailure(message, recoveryPending) };
    }
  }

  async hasBookOnShelf(bookId: string): Promise<boolean> {
    return (await this.bookshelf.loadShelfBook('local', bookId)) !== undefined;
  }

  async reconcilePendingImport(targets: PendingLocalImportTarget[],
    current?: () => boolean): Promise<'confirmed' | 'undispatched' | 'unknown'> {
    return (await this.reconcilePendingImportDetailed(targets, current)).confirmation;
  }

  async reconcilePendingImportDetailed(targets: PendingLocalImportTarget[],
    current?: () => boolean): Promise<LocalImportReconcileResult> {
    const byId = new Map<string, PendingLocalImportTarget>();
    for (const target of targets) {
      const bookId = target.bookId.trim();
      if (bookId.length > 0 && !byId.has(bookId)) {
        const entry: PendingLocalImportTarget = {
          bookId,
          existedBeforeImport: target.existedBeforeImport,
        };
        if (target.existedBeforeImportUnknown === true) entry.existedBeforeImportUnknown = true;
        if (typeof target.transactionId === 'string' && target.transactionId.length > 0) {
          entry.transactionId = target.transactionId;
        }
        byId.set(bookId, entry);
      }
    }
    if (byId.size === 0) return { confirmation: 'unknown', unresolvedTargets: [] };
    let confirmedCount = 0;
    let absentCount = 0;
    const absentTargets: PendingLocalImportTarget[] = [];
    const unresolved: PendingLocalImportTarget[] = [];
    for (const target of byId.values()) {
      if (current !== undefined && !current()) return { confirmation: 'unknown', unresolvedTargets: Array.from(byId.values()) };
      if (target.transactionId !== undefined) {
        let queryData: JsonObject | undefined;
        try {
          const queryResult = await this.requestImport('import.transaction.query',
            { transactionId: target.transactionId }, current);
          queryData = queryResult.data;
        } catch (_) {
          unresolved.push(target);
          continue;
        }
        const decision = classifyImportTransactionQueryResponse(queryData, target.transactionId, {
          expectedSourceId: 'local',
          expectedBookId: target.bookId,
        });
        if (decision === 'rolled_back') {
          this.rollbackTokenMap().delete(target.transactionId);
          absentCount += 1;
          absentTargets.push(target);
          continue;
        }
        if (decision === 'committed_with_token') {
          const receiptObj = queryData?.['receipt'] as JsonObject | undefined;
          const tokenObj = (receiptObj?.['rollbackToken'] as JsonObject | undefined) ??
            this.rollbackTokenMap().get(target.transactionId);
          const status = await this.inspectLocalBookReadability(target.bookId);
          if (status === 'readable' && !target.existedBeforeImport && target.existedBeforeImportUnknown !== true) {
            if (tokenObj !== undefined) {
              try {
                const finalizedResult = await this.requestImport('import.finalize', { rollbackToken: tokenObj }, current);
                if (finalizedResult.data['kind'] !== 'localBook' ||
                  this.requiredObject(finalizedResult.data, 'data')['finalized'] !== true) {
                  unresolved.push(target);
                  continue;
                }
                this.rollbackTokenMap().delete(target.transactionId);
                confirmedCount += 1;
                continue;
              } catch (_) {
                unresolved.push(target);
                continue;
              }
            }
          } else if (status === 'absent' && tokenObj !== undefined) {
            try {
              await this.requestImport('import.rollback', { rollbackToken: tokenObj }, current);
              this.rollbackTokenMap().delete(target.transactionId);
              absentCount += 1;
              absentTargets.push(target);
              continue;
            } catch (_) {
              unresolved.push(target);
              continue;
            }
          }
          unresolved.push(target);
          continue;
        }
        if (decision === 'finalized') {
          const status = await this.inspectLocalBookReadability(target.bookId);
          // SPEC_2 §4.2 #5: re-importing an already-shelved book cannot be confirmed from shelf existence alone.
          if (status === 'readable' && !target.existedBeforeImport && target.existedBeforeImportUnknown !== true) {
            this.rollbackTokenMap().delete(target.transactionId);
            confirmedCount += 1;
          } else {
            unresolved.push(target);
          }
          continue;
        }
        // omitted, committed_without_token, invalid, unavailable -> remain unresolved.
        unresolved.push(target);
        continue;
      }
      const status = await this.inspectLocalBookReadability(target.bookId);
      if (status === 'io_error' || (status === 'unreadable' && (!target.existedBeforeImport || target.existedBeforeImportUnknown === true))) {
        unresolved.push(target);
        continue;
      }
      if (status === 'readable' && !target.existedBeforeImport && target.existedBeforeImportUnknown !== true) {
        confirmedCount += 1;
      } else if (status === 'readable' && target.existedBeforeImport) {
        // SPEC_2 §4.2 #5: never confirm a re-import solely because the book already existed on shelf.
        unresolved.push(target);
      } else {
        absentCount += 1;
        if (status === 'absent') {
          absentTargets.push(target);
        }
        unresolved.push(target);
      }
    }
    if (confirmedCount === byId.size) return { confirmation: 'confirmed', unresolvedTargets: [] };
    if (absentCount === byId.size) {
      for (const target of absentTargets) {
        if (current !== undefined && !current()) break;
        await this.reclaimUnreferencedLocalBookOriginal(target.bookId, current);
      }
      return { confirmation: 'undispatched', unresolvedTargets: [] };
    }
    return { confirmation: 'unknown', unresolvedTargets: unresolved.length > 0 ? unresolved : Array.from(byId.values()) };
  }

  private async reclaimUnreferencedLocalBookOriginal(bookId: string, current?: () => boolean): Promise<void> {
    if (extractLocalBookSha256(bookId) === undefined) return;
    if (current !== undefined && !current()) return;
    const owner = this.runtimeOwner as {
      releaseLocalBookAsset?: (
        id: string,
        originalLibrary?: () => boolean,
        beforeUnlink?: () => Promise<boolean>,
      ) => Promise<void>;
    };
    if (typeof owner.releaseLocalBookAsset !== 'function') return;
    try {
      await owner.releaseLocalBookAsset(bookId, undefined, async (): Promise<boolean> => {
        const verdict = await verifyLocalBookOriginalReclaimable(
          this.runtimeOwner,
          bookId,
          undefined,
          {
            timeoutMs: readerCoreRequestTimeoutMs('local_book.original.reclaim.verify'),
            canDispatch: current,
            shouldCancel: current === undefined ? undefined : (): boolean => !current(),
          },
        );
        if (!verdict.reclaimable) {
          hilog.info(
            DOMAIN,
            'ReaderImport',
            'Retaining un-shelved local original (fail-closed): reason=%{public}s blockers=%{public}d',
            verdict.reason,
            verdict.blockerCount,
          );
          return false;
        }
        if (current !== undefined && !current()) return false;
        return true;
      });
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'unknown';
      hilog.warn(DOMAIN, 'ReaderImport', 'Deferred un-shelved local original unlink after reclaim verify: %{public}s', errorName);
    }
  }

  private async hasReadableToc(bookId: string): Promise<'readable' | 'empty' | 'error'> {
    try {
      return (await ReadingSessionGateway.loadLocalToc(this.runtimeOwner, bookId)).entries.length > 0 ? 'readable' : 'empty';
    } catch (error) {
      hilog.warn(DOMAIN, 'Reader', 'Readable original TOC check failed: %{private}s', errorMessageOf(error));
      return 'error';
    }
  }

  private async inspectLocalBookReadability(bookId: string): Promise<'readable' | 'absent' | 'unreadable' | 'io_error'> {
    let existing: Awaited<ReturnType<ReaderCoreGateway['loadShelfBook']>>;
    try {
      existing = await this.bookshelf.loadShelfBook('local', bookId);
    } catch (error) {
      hilog.warn(DOMAIN, 'Reader', 'Pending import shelf check failed: %{private}s', errorMessageOf(error));
      return 'io_error';
    }
    if (existing === undefined) return 'absent';
    if (existing.localOriginalMissing === true) return 'unreadable';
    const toc = await this.hasReadableToc(bookId);
    if (toc === 'error') return 'io_error';
    return toc === 'readable' ? 'readable' : 'unreadable';
  }

  private async readableOriginal(bookId: string): Promise<boolean> {
    const existing = await this.bookshelf.loadShelfBook('local', bookId);
    if (existing === undefined || existing.localOriginalMissing === true) return false;
    return (await this.hasReadableToc(bookId)) === 'readable';
  }
  private requestImport(method: string, params: JsonObject, canDispatch?: () => boolean): Promise<ReaderCoreResultEvent> {
    return canDispatch === undefined ? this.runtimeOwner.request(method, params) :
      this.runtimeOwner.request(method, params, { canDispatch });
  }

  private async finalizeCommittedImport(rollbackToken: JsonObject, originalLibrary?: () => boolean): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (originalLibrary !== undefined && (!originalLibrary() || !this.runtimeOwner.admitsDirectoryState())) break;
      try {
        const result = await this.requestImport('import.finalize', { rollbackToken }, originalLibrary);
        if (result.data['kind'] === 'localBook' && this.requiredObject(result.data, 'data')['finalized'] === true) return true;
      } catch (error) {
        hilog.warn(DOMAIN, 'Reader', 'Committed import finalize attempt failed: %{private}s', errorMessageOf(error));
      }
    }
    if (originalLibrary !== undefined && !originalLibrary()) return false;
    try { await this.runtimeOwner.enqueuePendingLocalImportFinalize(rollbackToken); }
    catch (error) {
      hilog.error(DOMAIN, 'Reader', 'Local import finalize recovery queue unavailable');
      throw error;
    }
    return false;
  }

  private isDeterministicCoreRejection(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const event = (error as { event?: { error?: { code?: unknown } } }).event;
    const code = event?.error?.code;
    return code === 'UNKNOWN_METHOD' || code === 'INVALID_PARAMS' || code === 'INVALID_PROTOCOL_VERSION' || code === 'INVALID_MESSAGE';
  }
  private async parse(bookId: string, filePath: string, fileName: string, canDispatch?: () => boolean): Promise<JsonObject> {
    const result = await this.requestImport('import.parse', { kind: 'localBook', input: { bookId, filePath, fileName } }, canDispatch);
    const preview = this.requiredObject(result.data, 'preview');
    const integrity = this.requiredObject(this.requiredObject(preview, 'summary'), 'integrity');
    if (integrity['schemaVersion'] !== 1 || (integrity['readability'] !== 'complete' && integrity['readability'] !== 'recoverable'))
      throw new Error('local_book_not_readable: incomplete content');
    return result.data;
  }
  private persist(bookId: string, parsed: JsonObject, canDispatch?: () => boolean,
    transactionId?: string): Promise<ReaderCoreResultEvent> {
    const txId = transactionId ?? this.allocateTransactionId(bookId);
    return this.requestImport('import.persist', {
      transactionId: txId, parsed,
    }, canDispatch);
  }

  private shelfAddParams(result: ReaderCoreResultEvent): ShelfBookUpsert {
    const persisted = this.requiredObject(result.data, 'persisted');
    if (persisted['kind'] !== 'localBook') {
      throw new Error('import.persist returned a non-local-book result');
    }
    const book = this.requiredObject(this.requiredObject(persisted, 'data'), 'book');
    const bookId = this.string(book, 'bookId'), title = this.string(book, 'title'), author = this.string(book, 'author');
    if (bookId === undefined || title === undefined || author === undefined) throw new Error('Core result lacks book identity');
    return { sourceId: 'local', bookId, title, author, coverUrl: this.string(book, 'coverUrl'),
      intro: this.string(book, 'intro'), kind: this.string(book, 'kind'), lastChapter: this.string(book, 'lastChapter') };
  }

  private requiredObject(value: JsonObject, key: string): JsonObject {
    const candidate = value[key];
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      throw new Error(`Core result is missing object ${key}`);
    }
    return candidate as JsonObject;
  }

  private string(value: JsonObject, key: string): string | undefined {
    const field = value[key];
    if (field === undefined || field === null) return undefined;
    if (typeof field !== 'string') throw new Error(`Core result has invalid ${key}`);
    return field;
  }

  static rematerializeFailureMessage(bookId: string): string {
    return localBookRematerializeFailureMessage(bookId);
  }

  /** Re-materialize a retained local `.source` copy when restore fence or partial DB state left the book unadopted. */
  rematerializeRetainedLocalBook(bookId: string, fileNameHint?: string): Promise<boolean> {
    const normalized = bookId.trim();
    const activation = this.runtimeOwner.currentLibraryActivationChecker();
    if (normalized.length === 0 || !activation() || !this.runtimeOwner.admitsDirectoryState()) return Promise.resolve(false);
    const currentMap = this.ownerState().rematerializeInFlight;
    const active = currentMap.get(normalized);
    if (active?.activation()) return active.task;
    const current = (): boolean => activation() && this.runtimeOwner.admitsDirectoryState() &&
      currentMap.get(normalized)?.activation === activation;
    const task = Promise.resolve().then((): Promise<boolean> =>
      this.runRematerializeRetainedLocalBook(normalized, current, activation, fileNameHint))
      .finally((): void => {
        if (currentMap.get(normalized)?.task === task) currentMap.delete(normalized);
      });
    currentMap.set(normalized, { activation, task });
    return task;
  }

  private async runRematerializeRetainedLocalBook(bookId: string, current: () => boolean,
    activation: () => boolean, fileNameHint?: string): Promise<boolean> {
    if (!current()) return false;
    clearLocalBookRematerializeFailureMessage(bookId);
    const filePath = await this.runtimeOwner.localBooks.retainedLocalBookSourcePath(bookId, current);
    if (!current() || filePath === undefined || filePath.trim().length === 0) return false;
    let rawHint = fileNameHint?.trim() ?? '';
    if (rawHint.length === 0) {
      const shelf = await this.bookshelf.loadShelfBook('local', bookId, current).catch((): undefined => undefined);
      if (!current()) return false;
      rawHint = shelf?.title?.trim() ?? '';
    }
    const sanitizedHint = rawHint.replace(/[/\\:\u0000-\u001f\u007f]+/g, ' ').trim();
    const baseName = sanitizedHint.length > 0 ? sanitizedHint : (bookId.replace(/^local:/, '') || 'local-book');
    const hasExt = /\.(txt|epub|mobi|azw|azw3|kf8|fb2|umd|cbz|cbr)$/i.test(baseName);
    const defaultExt = await sniffLocalBookExtension(filePath);
    if (!current()) return false;
    const fileName = hasExt ? baseName : `${baseName}${defaultExt}`;
    // Core retains a prepared publication at parse. Drain that entire operation before library replacement.
    return this.runtimeOwner.trackLibraryOperation(Promise.resolve().then(async (): Promise<boolean> => {
      if (!current()) return false;
      try {
        // Check shelf ownership before parsing to avoid resurrecting a removed book (D2-4.3).
        const shelfBeforeParse = await this.bookshelf.loadShelfBook('local', bookId, current);
        if (!current() || shelfBeforeParse === undefined) return false;
        const parsed = await this.parse(bookId, filePath, fileName, current);
        if (!current()) return false;
        // Re-check shelf ownership immediately before persist to guard against concurrent removal (D2-4.3).
        const shelfBeforePersist = await this.bookshelf.loadShelfBook('local', bookId, current);
        if (!current() || shelfBeforePersist === undefined) return false;
        const persisted = await this.persist(bookId, parsed, current);
        // Once committed, only the original library may consume the cleanup token, even during teardown.
        const token = this.requiredObject(persisted.data, 'rollbackToken');
        await this.finalizeCommittedImport(token, activation);
        return current();
      } catch (error) {
        if (!current()) return false;
        if (isLocalBookPositionMigrationRequiredError(error)) {
          recordLocalBookRematerializeFailureMessage(bookId, LOCAL_REMATERIALIZE_MIGRATION_MESSAGE, activation);
        }
        hilog.warn(DOMAIN, 'ReaderImport', 'rematerializeRetainedLocalBook failed: %{private}s', errorMessageOf(error));
        return false;
      }
    }));
  }
}

export { BOOKSHELF_DROP_FILE_LIMIT };

export interface BookshelfFileDrop {
  readonly uris: string[];
  readonly failure?: 'noLocalFile' | 'tooManyFiles';
}

export function bookshelfFileDropTypes(): uniformTypeDescriptor.UniformDataType[] {
  const types = uniformTypeDescriptor.UniformDataType;
  return [types.FILE_URI, types.FILE];
}

/** Keep OS-issued local file URIs intact so the Host can read using their grants. */
export function readBookshelfFileDrop(records: unifiedDataChannel.UnifiedRecord[]): BookshelfFileDrop {
  if (records.length > BOOKSHELF_DROP_FILE_LIMIT) return { uris: [], failure: 'tooManyFiles' };
  const types = uniformTypeDescriptor.UniformDataType;
  const uris = new Set<string>();
  for (const record of records) {
    try {
      let uri: string | undefined;
      if (record.getTypes().includes(types.FILE_URI)) {
        const data = record.getEntry(types.FILE_URI) as uniformDataStruct.FileUri | undefined;
        if (data?.uniformDataType === types.FILE_URI && data.fileType !== types.DIRECTORY) uri = data.oriUri;
      } else if (record.getType() === types.FILE) {
        uri = (record as unifiedDataChannel.File).uri;
      }
      if (typeof uri === 'string' && uri.startsWith('file://') && uri.length <= 8192 && !/[\u0000\r\n]/.test(uri)) {
        uris.add(uri);
      }
    } catch (_) {
      // One unreadable record does not prevent another file from being imported.
    }
  }
  return uris.size === 0 ? { uris: [], failure: 'noLocalFile' } : { uris: Array.from(uris) };
}
