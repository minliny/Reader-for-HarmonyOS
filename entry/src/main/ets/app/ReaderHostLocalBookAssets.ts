import { readerForegroundWork, type ReaderForegroundWork } from '../common/ReaderForegroundWork';
import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import statvfs from '@ohos.file.statvfs';
import picker from '@ohos.file.picker';
import fileUri from '@ohos.file.fileuri';
import cryptoFramework from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { JsonObject } from '@reader/core-harmony';
import {
  localImportFailure,
  LocalBookSelectionFailure,
  parsePendingLocalImportIntentBookIds,
  READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE,
  type LocalImportFailure,
} from '../common/LocalBookImportContracts';
import { ReaderDocumentPickerActivity } from '../platform/ReaderDocumentPickerActivity';
import { errorMessageOf } from '../common/ErrorMessage';
import type { ReaderPublicSearchHttpFixture } from './diagnostics/ReaderPublicSearchHttpFixture';
import { readerHostFilesDirectory } from '../common/diagnostics/ReaderPublicFixtureScope';
import { READER_VM_LOCAL_SHA256, READER_VM_LOCAL_TITLE } from '../common/diagnostics/ReaderVmJourneyData';
import { READER_LOCAL_BOOK_PICKER_FILTER, isReaderLocalBookFileName } from './ReaderLocalBookFormatAdmission';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import { registerLibraryActivationCacheReset } from './ReaderLibraryActivationFence';
import { ensureReaderHostDirectory, readBoundedUtf8Document, requireSelectedDocumentFileName, writeReaderAtomicUtf8File } from './ReaderHostJsonDocuments';
import { openAndStatReadOnly } from '../platform/storage/ReaderSandboxTopology';

const LOG_DOMAIN = 0x5244;

export type LocalBookInput = {
  fileName: string;
  bookId: string;
  stagedPath: string;
  assetKind: 'source' | 'epub' | 'none';
};

export type LocalBookAssetCommit = {
  bookId: string;
  assetKind: 'source' | 'epub' | 'none';
  path: string;
  created: boolean;
};

export type LocalBookPreparation =
  | { state: 'ready'; input: LocalBookInput }
  | { state: 'failed'; fileName: string; failure?: LocalImportFailure };

/**
 * One opaque local-book compensation token which was durably committed by
 * Core but whose `import.finalize` acknowledgement did not reach the Host.
 * The token never enters page state or diagnostics; it stays inside the
 * app-private recovery queue until Core accepts it exactly once.
 */
export type PendingLocalImportFinalize = {
  transactionId: string;
  rollbackToken: JsonObject;
};

// Count queued as well as active work so an activation cannot replace a live lane.
interface StageScanLane {
  serial: AsyncSerialLane;
  pending: number;
}

/**
 * Owns Host-side local-book picker selection, private SHA-256 staging,
 * immutable source asset commits/rollbacks, abandoned-stage recovery, and the
 * bounded `import.finalize` recovery queue.
 */
export class ReaderHostLocalBookAssets {
  private static readonly LocalBookSelectionLimit = 50;
  private static readonly LocalBookLimitBytes = 64 * 1024 * 1024;
  private static readonly StageSpaceReserveBytes = 16 * 1024 * 1024;
  private static readonly stageRecoveries = new Map<string, Promise<void>>();
  private static readonly stageScanLanes = new Map<string, StageScanLane>();
  private static readonly deferredStages = new Map<string, Map<string, 'deferred' | 'released'>>();
  private static readonly releasesDuringScan = new Map<string, Set<string>>();
  private static readonly activeStageNames = new Map<string, Set<string>>();
  // Stage paths are allocated by short-lived Host instances as UIAbility
  // windows are recreated. Share the sequence per directory so two such
  // instances in one process cannot truncate each other's `.book` file.
  private static readonly stageSequences = new Map<string, number>();
  private static readonly stagingReservations = new Map<string, number>();
  private static readonly HashChunkBytes = 1024 * 1024;
  private static readonly LocalBookStagingConcurrency = 2;
  /** Keep deferred cleanup bounded even if a caller repeatedly loses replies. */
  private static readonly PendingLocalImportFinalizeFormatVersion = 1;
  private static readonly PendingLocalImportFinalizeMaxEntries = 8;
  // Local-book journals larger than 64 KiB are Core references. The inline
  // form is therefore comfortably below this bound; this also fences a
  // corrupt/malicious queue from consuming app-private storage at startup.
  private static readonly PendingLocalImportFinalizeMaxTokenBytes = 256 * 1024;
  private static readonly PendingLocalImportFinalizeMaxFileBytes = 2 * 1024 * 1024;

  private context: common.UIAbilityContext;
  private readonly fixtureDirectory: string | undefined;
  private readonly publicSearchHttpFixture: ReaderPublicSearchHttpFixture | undefined;
  private readonly publicSearchHttpIsCurrent: (() => boolean) | undefined;
  private readonly startsNewWork: () => boolean;
  private readonly foreground?: ReaderForegroundWork;
  // Recovery is normally a single-flight startup task. Keep the reference
  // mutable so a transient filesystem/permission failure can be retried by a
  // later picker invocation in the same UIAbility instead of poisoning that
  // instance with one permanently rejected Promise.
  private coreStageReconciler: (() => Promise<void>) | undefined = undefined;
  /** Serializes read/modify/write operations on the finalize queue. */
  private pendingFinalizeWriteTail: Promise<void> = Promise.resolve();

  private static stageScanLaneFor(directory: string): StageScanLane {
    let lane = ReaderHostLocalBookAssets.stageScanLanes.get(directory);
    if (lane === undefined) {
      lane = { serial: new AsyncSerialLane(), pending: 0 };
      ReaderHostLocalBookAssets.stageScanLanes.set(directory, lane);
    }
    return lane;
  }

  private static markStageActive(directory: string, stageName: string): void {
    let active = ReaderHostLocalBookAssets.activeStageNames.get(directory);
    if (active === undefined) {
      active = new Set<string>();
      ReaderHostLocalBookAssets.activeStageNames.set(directory, active);
    }
    active.add(stageName);
  }

  private static clearStageActive(directory: string, stageName: string): void {
    const active = ReaderHostLocalBookAssets.activeStageNames.get(directory);
    if (active === undefined) return;
    active.delete(stageName);
    if (active.size === 0) ReaderHostLocalBookAssets.activeStageNames.delete(directory);
  }

  private static isStageActive(directory: string, stageName: string): boolean {
    return ReaderHostLocalBookAssets.activeStageNames.get(directory)?.has(stageName) === true;
  }

  private static setStageState(directory: string, stageName: string, state: 'deferred' | 'released'): void {
    let entries = ReaderHostLocalBookAssets.deferredStages.get(directory);
    if (entries === undefined) {
      entries = new Map<string, 'deferred' | 'released'>();
      ReaderHostLocalBookAssets.deferredStages.set(directory, entries);
    }
    if (entries.get(stageName) === 'released') return;
    entries.set(stageName, state);
  }

  private static isStageReleased(directory: string, stageName: string): boolean {
    return ReaderHostLocalBookAssets.deferredStages.get(directory)?.get(stageName) === 'released';
  }

  private static removeStageDeferred(directory: string, stageName: string): void {
    const entries = ReaderHostLocalBookAssets.deferredStages.get(directory);
    if (entries === undefined) return;
    entries.delete(stageName);
    if (entries.size === 0) ReaderHostLocalBookAssets.deferredStages.delete(directory);
  }

  private static hasActiveStageForHash(directory: string, hash: string): boolean {
    const suffixSource = `-${hash}.source`;
    const suffixEpub = `-${hash}.epub`;
    const active = ReaderHostLocalBookAssets.activeStageNames.get(directory);
    if (active !== undefined) {
      for (const name of active) {
        if (name.endsWith(suffixSource) || name.endsWith(suffixEpub)) return true;
      }
    }
    return false;
  }

  private static resetIdleCachesFor(directory: string, filesDir: string): void {
    ReaderHostLocalBookAssets.stageRecoveries.delete(directory);
    ReaderHostLocalBookAssets.deferredStages.delete(directory);
    if ((ReaderHostLocalBookAssets.stageScanLanes.get(directory)?.pending ?? 0) === 0) {
      ReaderHostLocalBookAssets.stageScanLanes.delete(directory);
      ReaderHostLocalBookAssets.releasesDuringScan.delete(directory);
    }
    const active = ReaderHostLocalBookAssets.activeStageNames.get(directory);
    if (active !== undefined && active.size === 0) {
      ReaderHostLocalBookAssets.activeStageNames.delete(directory);
    }
    const reserved = ReaderHostLocalBookAssets.stagingReservations.get(filesDir);
    if (reserved !== undefined && reserved <= 0) {
      ReaderHostLocalBookAssets.stagingReservations.delete(filesDir);
    }
  }

  setCoreStageReconciler(reconciler: (() => Promise<void>) | undefined): void {
    this.coreStageReconciler = reconciler;
  }

  constructor(
    context: common.UIAbilityContext,
    fixtureDirectory: string | undefined,
    publicSearchHttpFixture: ReaderPublicSearchHttpFixture | undefined,
    publicSearchHttpIsCurrent: (() => boolean) | undefined,
    startsNewWork: () => boolean = (): boolean => true,
    scope?: object,
  ) {
    this.context = context;
    this.fixtureDirectory = fixtureDirectory;
    this.publicSearchHttpFixture = publicSearchHttpFixture;
    this.publicSearchHttpIsCurrent = publicSearchHttpIsCurrent;
    this.startsNewWork = startsNewWork;
    this.foreground = scope === undefined ? undefined : readerForegroundWork(scope);
    const directory = this.localBookStageDirectory();
    const filesDir = context.filesDir;
    if (scope !== undefined) registerLibraryActivationCacheReset((): void => {
      const currentDirectory = this.localBookStageDirectory();
      const currentFilesDir = this.context.filesDir;
      ReaderHostLocalBookAssets.resetIdleCachesFor(currentDirectory, currentFilesDir);
      if (currentDirectory !== directory || currentFilesDir !== filesDir) {
        ReaderHostLocalBookAssets.resetIdleCachesFor(directory, filesDir);
      }
    }, scope);
    void this.stageRecoveryFor(directory).catch((): void => { /* Hash admission retries a failed inventory. */ });
  }

  attachAbilityContext(context: common.UIAbilityContext): void {
    this.context = context;
  }

  private static stageRecoveryFor(directory: string, recover: () => Promise<boolean>): Promise<void> {
    const existing = ReaderHostLocalBookAssets.stageRecoveries.get(directory);
    if (existing !== undefined) {
      return existing;
    }
    const pending = recover().then((): void => {});
    const retryable = pending.catch((error: Error): Promise<never> => {
      if (ReaderHostLocalBookAssets.stageRecoveries.get(directory) === retryable) {
        ReaderHostLocalBookAssets.stageRecoveries.delete(directory);
      }
      return Promise.reject(error);
    });
    ReaderHostLocalBookAssets.stageRecoveries.set(directory, retryable);
    return retryable;
  }

  async selectLocalBookUris(canOpenPicker: () => boolean): Promise<string[] | undefined> {
    this.requireNewWork();
    const pickerWindowEpoch = ReaderDocumentPickerActivity.windowEpoch();
    if (this.fixtureDirectory !== undefined && this.publicSearchHttpFixture === 'vm-journeys') {
      return undefined;
    }
    if (typeof canIUse === 'function' && !canIUse('SystemCapability.FileManagement.UserFileService')) {
      throw new Error('Local book picker is unavailable');
    }
    const options = new picker.DocumentSelectOptions();
    options.fileSuffixFilters = [
      READER_LOCAL_BOOK_PICKER_FILTER,
    ];
    options.maxSelectNumber = ReaderHostLocalBookAssets.LocalBookSelectionLimit;

    if (!canOpenPicker()) throw new Error('Local book picker opening is no longer current');
    const pickerActivity = ReaderDocumentPickerActivity.begin(pickerWindowEpoch);
    let uris: string[];
    try { uris = await new picker.DocumentViewPicker(this.context).select(options); }
    finally { pickerActivity.finish(); }
    // Reject the complete provider response before parsing, allocating workers
    // or touching staged files. A truncated batch would silently lose choices.
    if (!Array.isArray(uris)) throw new LocalBookSelectionFailure('invalidSelection');
    if (uris.length > ReaderHostLocalBookAssets.LocalBookSelectionLimit) throw new LocalBookSelectionFailure('selectionLimit');
    for (const uri of uris) {
      if (typeof uri !== 'string' || uri.length === 0) throw new LocalBookSelectionFailure('invalidSelection');
    }
    return uris;
  }

  async stageSelectedLocalBookUri(uri: string): Promise<LocalBookPreparation> {
    this.requireNewWork();
    // Filename parsing is part of the per-item boundary. A malformed
    // provider URI must become one failed row, not reject Promise.all
    // and discard the outcomes of other selected files.
    let fileName = '未命名文件';
    try {
      fileName = requireSelectedDocumentFileName(uri);
      // A document provider may ignore the picker suffix filter. Check
      // each returned file before allocating space or reading its bytes.
      if (!isReaderLocalBookFileName(fileName)) throw new Error('Unsupported local book format');
      return {
        state: 'ready',
        input: await this.stageLocalBook(uri, fileName),
      };
    } catch (error) {
      const message = errorMessageOf(error);
      hilog.error(LOG_DOMAIN, 'Reader', 'Local file staging failed for %{private}s: %{private}s',
        fileName, message);
      return { state: 'failed', fileName, failure: localImportFailure(message) };
    }
  }

  async selectLocalBookInputs(canOpenPicker: () => boolean): Promise<LocalBookPreparation[]> {
    this.requireNewWork();
    if (this.fixtureDirectory !== undefined && this.publicSearchHttpFixture === 'vm-journeys') {
      const current = (): boolean => canOpenPicker() && this.publicSearchHttpIsCurrent?.() === true;
      if (!current()) throw new Error('Public local-book selection is no longer current');
      const source = `${this.fixtureDirectory}/reader-import/books/${READER_VM_LOCAL_SHA256}.source`;
      const input = await this.stageLocalBook(fileUri.getUriFromPath(source), `${READER_VM_LOCAL_TITLE}.txt`);
      if (input.bookId !== `local:${READER_VM_LOCAL_SHA256}` || !current()) {
        await this.discardLocalBookInput(input);
        throw new Error('Public local-book selection identity changed');
      }
      return [{ state: 'ready', input }];
    }
    const selectedUris = await this.selectLocalBookUris(canOpenPicker);
    if (selectedUris === undefined || selectedUris.length === 0) return [];
    const prepared: LocalBookPreparation[] = new Array<LocalBookPreparation>(selectedUris.length);
    let nextIndex = 0;
    const workers: Promise<void>[] = [];
    const workerCount = Math.min(ReaderHostLocalBookAssets.LocalBookStagingConcurrency, selectedUris.length);
    for (let worker = 0; worker < workerCount; worker += 1) {
      workers.push((async (): Promise<void> => {
        while (nextIndex < selectedUris.length) {
          const index = nextIndex;
          nextIndex += 1;
          prepared[index] = await this.stageSelectedLocalBookUri(selectedUris[index]);
        }
      })());
    }
    await Promise.all(workers);
    return prepared;
  }

  /** Same bounded read/hash/private staging as the picker, using the OS URI grant. */
  async prepareSystemLocalBookInput(uri: string, admitFileName?: (fileName: string) => boolean): Promise<LocalBookPreparation> {
    this.requireNewWork();
    let fileName = '未命名文件';
    try {
      if (uri.length > 8192 || !uri.startsWith('file://') || /[\u0000\r\n]/.test(uri)) {
        throw new Error('Selected document URI is invalid');
      }
      fileName = requireSelectedDocumentFileName(uri);
      if (!isReaderLocalBookFileName(fileName) || admitFileName?.(fileName) === false) {
        return { state: 'failed', fileName,
          failure: { code: 'unsupportedFormat', message: '暂不支持此文件格式，请选择其他电子书文件' } };
      }
      return { state: 'ready', input: await this.stageLocalBook(uri, fileName) };
    } catch (error) {
      return { state: 'failed', fileName, failure: localImportFailure(errorMessageOf(error)) };
    }
  }

  /**
   * Commit the Host-owned source asset only after Core has accepted and
   * persisted the parsed book. All formats retain their immutable original
   * for resources, parser upgrades and interruption recovery.
   */
  async commitLocalBookInput(input: LocalBookInput): Promise<LocalBookAssetCommit> {
    this.requireNewWork();
    const hash = this.requireLocalBookHash(input.bookId);
    const stagedPath = this.requireLocalBookStagePath(input, hash);
    const directory = this.localBookStageDirectory();
    const stageName = stagedPath.slice(directory.length + 1);
    await ensureReaderHostDirectory(this.localBookAssetDirectory());
    const finalPath = `${this.localBookAssetDirectory()}/${hash}.source`;
    await this.assertRecoveredOriginal(directory, hash, stagedPath);
    const lane = ReaderHostLocalBookAssets.stageScanLaneFor(directory);
    lane.pending += 1;
    return lane.serial.enqueue(async (): Promise<LocalBookAssetCommit> => {
      try {
        const finalState = await this.verifyDurableOriginal(finalPath, hash);
        if (finalState === 'verified') {
          await this.discardLocalBookInput(input);
          return { bookId: input.bookId, assetKind: 'source', path: finalPath, created: false };
        }
        if (finalState === 'invalid') {
          const stagedHash = await this.hashLocalBookFile(stagedPath);
          if (stagedHash !== hash) {
            throw new Error('Staged local book original failed integrity verification');
          }
          const finalStat = await fileIo.lstat(finalPath);
          if (finalStat.isDirectory()) {
            throw new Error('Existing local book original path is a directory');
          }
          hilog.warn(LOG_DOMAIN, 'Reader',
            'Atomically replacing corrupted durable local book original with verified staged copy: %{private}s',
            stageName);
          await fileIo.moveFile(stagedPath, finalPath);
          ReaderHostLocalBookAssets.removeStageDeferred(directory, stageName);
          return { bookId: input.bookId, assetKind: 'source', path: finalPath, created: true };
        }
        try {
          await fileIo.moveFile(stagedPath, finalPath);
          ReaderHostLocalBookAssets.removeStageDeferred(directory, stageName);
          return { bookId: input.bookId, assetKind: 'source', path: finalPath, created: true };
        } catch (error) {
          // A second, identical import may have committed between verification and
          // move. Accept the durable file only after byte-integrity verification.
          let raceState: 'missing' | 'verified' | 'invalid' = 'invalid';
          try {
            raceState = await this.verifyDurableOriginal(finalPath, hash);
          } catch (_) {
            raceState = 'invalid';
          }
          if (raceState === 'verified') {
            await this.discardLocalBookInput(input);
            return { bookId: input.bookId, assetKind: 'source', path: finalPath, created: false };
          }
          throw error;
        }
      } catch (error) {
        this.releaseActiveLocalBookStage(input);
        throw error;
      } finally {
        ReaderHostLocalBookAssets.clearStageActive(directory, stageName);
        lane.pending -= 1;
      }
    });
  }

  /** Optional parser-upgrade input, confined to the retained immutable archive.
   * No picker permission, copying, hashing or parsing belongs on this Host path. */
  async retainedLocalBookSourcePath(bookId: string, isCurrent: () => boolean): Promise<string | undefined> {
    this.requireNewWork();
    if (!isCurrent() || !/^local:[0-9a-f]{64}$/.test(bookId)) return undefined;
    const hash = this.requireLocalBookHash(bookId);
    for (const extension of ['source', 'epub']) {
      const path = `${this.localBookAssetDirectory()}/${hash}.${extension}`;
      const exists = await fileIo.access(path);
      if (!isCurrent()) return undefined;
      if (exists) return path;
    }
    return undefined;
  }

  async discardLocalBookInput(input: LocalBookInput): Promise<void> {
    const hash = this.requireLocalBookHash(input.bookId);
    const stagedPath = this.requireLocalBookStagePath(input, hash);
    const directory = this.localBookStageDirectory();
    const stageName = stagedPath.slice(directory.length + 1);
    if (ReaderHostLocalBookAssets.isStageReleased(directory, stageName)) {
      ReaderHostLocalBookAssets.clearStageActive(directory, stageName);
      return;
    }
    try {
      await this.unlinkIfPresent(stagedPath);
      ReaderHostLocalBookAssets.removeStageDeferred(directory, stageName);
    } finally {
      ReaderHostLocalBookAssets.clearStageActive(directory, stageName);
    }
  }

  releaseActiveLocalBookStage(input: LocalBookInput): void {
    const hash = this.requireLocalBookHash(input.bookId);
    const stagedPath = this.requireLocalBookStagePath(input, hash);
    const directory = this.localBookStageDirectory();
    const stageName = stagedPath.slice(directory.length + 1);
    ReaderHostLocalBookAssets.clearStageActive(directory, stageName);
    ReaderHostLocalBookAssets.setStageState(directory, stageName, 'released');
    ReaderHostLocalBookAssets.releasesDuringScan.get(directory)?.add(stageName);
  }

  async rollbackLocalBookAsset(
    commit: LocalBookAssetCommit,
    beforeUnlink?: () => Promise<boolean>,
  ): Promise<void> {
    if (!commit.created) return;
    const hash = this.requireLocalBookHash(commit.bookId);
    const assetPath = this.requireLocalBookAssetPath(commit);
    const stageDirectory = this.localBookStageDirectory();
    const lane = ReaderHostLocalBookAssets.stageScanLaneFor(stageDirectory);
    lane.pending += 1;
    await lane.serial.enqueue(async (): Promise<void> => {
      try {
        if (!(await this.canUnlinkLocalBookAsset(commit.bookId, hash))) return;
        if (beforeUnlink !== undefined && !(await beforeUnlink())) return;
        if (beforeUnlink !== undefined && !(await this.canUnlinkLocalBookAsset(commit.bookId, hash))) return;
        await this.unlinkIfPresent(assetPath);
      } finally {
        lane.pending -= 1;
      }
    });
  }

  /**
   * Release the Host-owned source archive after Core has committed a local
   * book deletion. Runs optional Core reclaim verification and re-checks
   * pending import intents and active/deferred stages inside the shared stage
   * lane to close the check-to-unlink TOCTOU race.
   */
  async releaseLocalBookAsset(
    bookId: string,
    beforeUnlink?: () => Promise<boolean>,
  ): Promise<void> {
    const hash = this.requireLocalBookHash(bookId);
    const stageDirectory = this.localBookStageDirectory();
    const lane = ReaderHostLocalBookAssets.stageScanLaneFor(stageDirectory);
    lane.pending += 1;
    await lane.serial.enqueue(async (): Promise<void> => {
      try {
        if (!(await this.canUnlinkLocalBookAsset(bookId, hash))) return;
        if (beforeUnlink !== undefined && !(await beforeUnlink())) return;
        if (beforeUnlink !== undefined && !(await this.canUnlinkLocalBookAsset(bookId, hash))) return;
        await this.unlinkIfPresent(`${this.localBookAssetDirectory()}/${hash}.source`);
        await this.unlinkIfPresent(`${this.localBookAssetDirectory()}/${hash}.epub`);
      } finally {
        lane.pending -= 1;
      }
    });
  }

  /**
   * Retain one opaque Core compensation token when the visible shelf commit
   * succeeded but `import.finalize` did not receive an acknowledgement.
   * This file is app-private, bounded, and atomically replaced; no token is
   * written to logs, diagnostics, page state, or user export files.
   */
  async enqueuePendingLocalImportFinalize(rollbackToken: JsonObject): Promise<void> {
    const pending = this.decodePendingLocalImportFinalizeToken(rollbackToken);
    await this.withPendingFinalizeWrite(async (): Promise<void> => {
      const entries = await this.readPendingLocalImportFinalizesUnsafe();
      const existing = entries.findIndex(
        (entry: PendingLocalImportFinalize): boolean => entry.transactionId === pending.transactionId,
      );
      if (existing >= 0) {
        entries[existing] = pending;
      } else {
        entries.push(pending);
      }
      if (entries.length > ReaderHostLocalBookAssets.PendingLocalImportFinalizeMaxEntries) {
        throw new Error('pending local import finalize queue is full');
      }
      await this.writePendingLocalImportFinalizesUnsafe(entries);
    });
  }

  /** Read validated opaque cleanup work for the runtime startup drain. */
  async readPendingLocalImportFinalizes(): Promise<PendingLocalImportFinalize[]> {
    let entries: PendingLocalImportFinalize[] = [];
    await this.withPendingFinalizeWrite(async (): Promise<void> => {
      entries = await this.readPendingLocalImportFinalizesUnsafe();
    });
    return entries;
  }

  /** Remove one cleanup entry only after Core has accepted `import.finalize`. */
  async removePendingLocalImportFinalize(transactionId: string): Promise<void> {
    const normalized = this.requirePendingFinalizeTransactionId(transactionId);
    await this.withPendingFinalizeWrite(async (): Promise<void> => {
      const entries = await this.readPendingLocalImportFinalizesUnsafe();
      const remaining = entries.filter(
        (entry: PendingLocalImportFinalize): boolean => entry.transactionId !== normalized,
      );
      if (remaining.length !== entries.length) {
        // Keep an empty, valid document rather than unlinking the file. This
        // makes the successful removal itself crash-safe and idempotent.
        await this.writePendingLocalImportFinalizesUnsafe(remaining);
      }
    });
  }

  private requireNewWork(): void {
    if (!this.startsNewWork()) throw new Error('Reader Host is no longer available after teardown');
  }

  private stageRecoveryFor(directory: string): Promise<void> {
    return ReaderHostLocalBookAssets.stageRecoveryFor(directory, (): Promise<boolean> => this.recoverAbandonedStages());
  }

  private async awaitStageRecovery(directory: string): Promise<void> {
    try { await this.stageRecoveryFor(directory); }
    catch (_) { await this.stageRecoveryFor(directory); }
  }

  async assertLocalBookImportReady(input: LocalBookInput, reservedFinalizeCount: number = 0): Promise<void> {
    const hash = this.requireLocalBookHash(input.bookId);
    const path = this.requireLocalBookStagePath(input, hash);
    await this.assertRecoveredOriginal(this.localBookStageDirectory(), hash, path);
    const pendingFinalizes = await this.readPendingLocalImportFinalizes();
    if (pendingFinalizes.length + Math.max(0, reservedFinalizeCount) >=
      ReaderHostLocalBookAssets.PendingLocalImportFinalizeMaxEntries) {
      throw new Error('pending local import finalize queue is full');
    }
  }

  private async assertRecoveredOriginal(directory: string, hash: string, ownPath?: string): Promise<void> {
    // Picking and copying can overlap startup, but hash admission requires a
    // completed inventory even when the first directory read failed.
    await this.awaitStageRecovery(directory);
    if (await this.hasLiveDeferredStage(directory, hash, ownPath)) {
      await this.coreStageReconciler?.();
      if (await this.hasLiveDeferredStage(directory, hash, ownPath)) {
        throw new Error('Local book original is awaiting stage recovery');
      }
    }
    this.requireNewWork();
  }

  private stageLocalBook(uri: string, fileName: string): Promise<LocalBookInput> {
    const run = (): Promise<LocalBookInput> => this.stageLocalBookOwned(uri, fileName);
    return this.foreground?.trackLocal(run) ?? run();
  }

  private async stageLocalBookOwned(uri: string, fileName: string): Promise<LocalBookInput> {
    const directory = this.localBookStageDirectory();
    let stagePath = this.nextStagePath();
    while (await fileIo.access(stagePath)) stagePath = this.nextStagePath();
    const initialStageName = stagePath.slice(directory.length + 1);
    let recoverableName: string | undefined;
    // Register the in-progress `.book` file immediately so concurrent Core reconciliation
    // cannot unlink it before hashing and atomic promotion to `*-<hash>.source`.
    ReaderHostLocalBookAssets.markStageActive(directory, initialStageName);
    try {
      await ensureReaderHostDirectory(directory);
      const contentHash = await this.copyAndHashLocalBook(uri, stagePath);
      await this.assertRecoveredOriginal(directory, contentHash);
      // Every complete original gets a recovery identity before Core sees it.
      const recoverablePath = `${stagePath.slice(0, -5)}-${contentHash}.source`;
      recoverableName = recoverablePath.slice(directory.length + 1);
      ReaderHostLocalBookAssets.markStageActive(directory, recoverableName);
      if (await fileIo.access(recoverablePath)) throw new Error('Local-book stage already exists');
      await fileIo.moveFile(stagePath, recoverablePath);
      ReaderHostLocalBookAssets.clearStageActive(directory, initialStageName);
      stagePath = recoverablePath;
      return {
        fileName,
        bookId: `local:${contentHash}`,
        stagedPath: stagePath,
        assetKind: 'source',
      };
    } catch (error) {
      try { await this.unlinkIfPresent(stagePath); }
      catch (cleanupError) {
        hilog.warn(LOG_DOMAIN, 'Reader', 'Local-book stage cleanup deferred: %{private}s', errorMessageOf(cleanupError));
      } finally {
        if (recoverableName !== undefined) ReaderHostLocalBookAssets.clearStageActive(directory, recoverableName);
        ReaderHostLocalBookAssets.clearStageActive(directory, initialStageName);
      }
      throw error;
    }
  }

  private async hasLiveActiveOrDeferredStageForHash(directory: string, hash: string): Promise<boolean> {
    if (ReaderHostLocalBookAssets.hasActiveStageForHash(directory, hash)) return true;
    return this.hasLiveDeferredStage(directory, hash);
  }

  private async hasLiveDeferredStage(directory: string, contentHash: string, ownPath?: string): Promise<boolean> {
    const candidates = ReaderHostLocalBookAssets.deferredStages.get(directory);
    if (candidates === undefined || candidates.size === 0) return false;
    const missingNames: string[] = [];
    try {
      for (const name of candidates.keys()) {
        const path = `${directory}/${name}`;
        if (path === ownPath || ReaderHostLocalBookAssets.isStageActive(directory, name) ||
          (!name.endsWith(`-${contentHash}.source`) && !name.endsWith(`-${contentHash}.epub`))) continue;
        try {
          await fileIo.stat(path);
          if (!ReaderHostLocalBookAssets.isStageActive(directory, name)) return true;
        } catch (error) {
          if (this.isMissingFile(error)) missingNames.push(name);
          else throw error;
        }
      }
      return false;
    } finally {
      for (const name of missingNames) {
        ReaderHostLocalBookAssets.removeStageDeferred(directory, name);
      }
    }
  }

  private async copyAndHashLocalBook(uri: string, stagePath: string): Promise<string> {
    return openAndStatReadOnly(uri, async (source: fileIo.File, stat: fileIo.Stat): Promise<string> => {
      if (!Number.isSafeInteger(stat.size) || stat.size <= 0) {
        throw new Error('Selected document has invalid file size');
      }
      if (stat.size > ReaderHostLocalBookAssets.LocalBookLimitBytes) { throw new Error('Local book exceeds 64 MiB limit'); }
      const freeBytes = await statvfs.getFreeSize(this.context.filesDir);
      const reserved = ReaderHostLocalBookAssets.stagingReservations.get(this.context.filesDir) ?? 0;
      if (freeBytes < stat.size + reserved + ReaderHostLocalBookAssets.StageSpaceReserveBytes) {
        throw new Error('Insufficient space for local book import');
      }
      ReaderHostLocalBookAssets.stagingReservations.set(this.context.filesDir, reserved + stat.size);
      try {
        const digest = cryptoFramework.createMd('SHA256');
        const buffer = new ArrayBuffer(ReaderHostLocalBookAssets.HashChunkBytes);
        const destination = await fileIo.open(
          stagePath,
          fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC,
        );
        let written = false;
        try {
          let totalBytes = 0;
          while (true) {
            const bytesRead = await fileIo.read(source.fd, buffer);
            if (bytesRead === 0) {
              break;
            }
            totalBytes += bytesRead;
            if (totalBytes > stat.size || totalBytes > ReaderHostLocalBookAssets.LocalBookLimitBytes) {
              throw new Error('Selected document exceeded its staging limit');
            }
            const chunk = new Uint8Array(buffer, 0, bytesRead);
            await digest.update({ data: chunk });
            let writtenBytes = 0;
            while (writtenBytes < bytesRead) {
              const writable = chunk.slice(writtenBytes);
              const writtenCount = await fileIo.write(destination.fd, writable.buffer);
              if (!Number.isSafeInteger(writtenCount) || writtenCount <= 0 || writtenCount > writable.byteLength) {
                throw new Error('Selected document staging destination stopped accepting bytes');
              }
              writtenBytes += writtenCount;
            }
          }
          if (totalBytes !== stat.size) {
            throw new Error('Selected document changed while being staged');
          }
          await fileIo.fsync(destination.fd);
          written = true;
        } finally {
          try { await fileIo.close(destination); }
          catch (error) { if (written) throw error; }
        }
        const output = await digest.digest();
        return this.digestToHex(output.data);
      } finally {
        const currentReserved = ReaderHostLocalBookAssets.stagingReservations.get(this.context.filesDir) ?? 0;
        const remaining = Math.max(0, currentReserved - stat.size);
        if (remaining === 0) ReaderHostLocalBookAssets.stagingReservations.delete(this.context.filesDir);
        else ReaderHostLocalBookAssets.stagingReservations.set(this.context.filesDir, remaining);
      }
    });
  }

  /**
   * Re-hash one completed staging file before crash recovery promotes it to
   * the durable asset directory. A filename is only an identity hint: a
   * torn/modified file must never become the bytes Core later reads for that
   * content identity. `undefined` denotes a permanently invalid size; I/O
   * failures still throw so recovery can retain the file for a later retry.
   */
  private async hashLocalBookFile(path: string): Promise<string | undefined> {
    const stat = await fileIo.stat(path);
    if (!Number.isSafeInteger(stat.size) || stat.size <= 0 ||
      stat.size > ReaderHostLocalBookAssets.LocalBookLimitBytes) {
      return undefined;
    }
    const digest = cryptoFramework.createMd('SHA256');
    const buffer = new ArrayBuffer(ReaderHostLocalBookAssets.HashChunkBytes);
    const file = await fileIo.open(path, fileIo.OpenMode.READ_ONLY);
    let totalBytes = 0;
    let read = false;
    try {
      while (true) {
        const bytesRead = await fileIo.read(file.fd, buffer);
        if (bytesRead === 0) {
          break;
        }
        if (!Number.isSafeInteger(bytesRead) || bytesRead < 0 ||
          bytesRead > buffer.byteLength) {
          throw new Error('Staged local book returned an invalid read length');
        }
        totalBytes += bytesRead;
        if (totalBytes > stat.size || totalBytes > ReaderHostLocalBookAssets.LocalBookLimitBytes) {
          throw new Error('Staged local book changed while being verified');
        }
        await digest.update({ data: new Uint8Array(buffer, 0, bytesRead) });
      }
      if (totalBytes !== stat.size) {
        throw new Error('Staged local book changed while being verified');
      }
      read = true;
    } finally {
      try { await fileIo.close(file); }
      catch (error) { if (read) throw error; }
    }
    const finalStat = await fileIo.stat(path);
    if (!Number.isSafeInteger(finalStat.size) || finalStat.size !== stat.size) {
      throw new Error('Staged local book changed while being verified');
    }
    const output = await digest.digest();
    return this.digestToHex(output.data);
  }

  private digestToHex(data: Uint8Array): string {
    const alphabet = '0123456789abcdef';
    let hex = '';
    for (const value of data) {
      hex += alphabet.charAt((value >>> 4) & 0x0f);
      hex += alphabet.charAt(value & 0x0f);
    }
    return hex;
  }

  private scanStageDirectory(
    _useCachedDeferred: boolean,
    deferActive: boolean,
    onVerifiedComplete: (stagePath: string, hash: string, ext: string) => Promise<boolean>,
  ): Promise<boolean> {
    const directory = this.localBookStageDirectory();
    const lane = ReaderHostLocalBookAssets.stageScanLaneFor(directory);
    lane.pending += 1;
    return lane.serial.enqueue(async (): Promise<boolean> => {
      const released = new Set<string>();
      ReaderHostLocalBookAssets.releasesDuringScan.set(directory, released);
      try {
        let entries: string[];
        try { entries = await fileIo.listFile(directory); }
        catch (error) {
          if (!this.isMissingFile(error)) throw error;
          entries = [];
        }
        const nextDeferred = new Map<string, 'deferred' | 'released'>();
        let hasUnsettledActive = false;
        for (const name of entries) {
          if (released.has(name) || ReaderHostLocalBookAssets.isStageReleased(directory, name)) {
            if (/\.(?:source|epub)$/.test(name)) nextDeferred.set(name, 'released');
            continue;
          }
          if (ReaderHostLocalBookAssets.isStageActive(directory, name)) {
            if (deferActive && /\.(?:source|epub)$/.test(name)) hasUnsettledActive = true;
            continue;
          }
          const stagePath = `${directory}/${name}`;
          const complete = /^[0-9]+-[0-9]+-([0-9a-f]{64})\.(source|epub)$/.exec(name);
          try {
            if (complete !== null) {
              const actualHash = await this.hashLocalBookFile(stagePath);
              if (actualHash === undefined || actualHash !== complete[1]) {
                hilog.error(LOG_DOMAIN, 'Reader',
                  'Discarding local-book stage with mismatched content identity: %{private}s', name);
                await this.unlinkIfPresent(stagePath);
                continue;
              }
              if (!(await onVerifiedComplete(stagePath, complete[1], complete[2]))) nextDeferred.set(name, 'deferred');
            } else if (/^[0-9]+-[0-9]+\.book$/.test(name)) {
              await this.unlinkIfPresent(stagePath);
            }
          } catch (error) {
            try {
              if (this.isMissingFile(error) && !(await fileIo.access(stagePath))) continue;
            } catch (_) { /* The original failure still needs reconciliation. */ }
            nextDeferred.set(name, 'deferred');
            hilog.warn(LOG_DOMAIN, 'Reader', 'Local-book stage reconciliation deferred for %{private}s: %{private}s',
              name, errorMessageOf(error));
          }
        }
        for (const name of released) nextDeferred.set(name, 'released');
        if (nextDeferred.size > 0) ReaderHostLocalBookAssets.deferredStages.set(directory, nextDeferred);
        else ReaderHostLocalBookAssets.deferredStages.delete(directory);
        return nextDeferred.size === 0 && !hasUnsettledActive;
      } finally {
        ReaderHostLocalBookAssets.releasesDuringScan.delete(directory);
        lane.pending -= 1;
      }
    });
  }

  private async recoverAbandonedStages(): Promise<boolean> {
    // Pre-Core stage sweep must never promote unconfirmed files into permanent storage.
    return this.scanStageDirectory(true, false, async (): Promise<boolean> => false);
  }

  /** Verify a durable asset path is a regular file whose SHA-256 matches `expectedHash`. */
  private async verifyDurableOriginal(
    path: string,
    expectedHash: string,
  ): Promise<'missing' | 'verified' | 'invalid'> {
    let stat: fileIo.Stat;
    try {
      stat = await fileIo.lstat(path);
    } catch (error) {
      if (this.isMissingFile(error)) return 'missing';
      throw error;
    }
    if (!stat.isFile()) return 'invalid';
    let actualHash: string | undefined;
    try {
      actualHash = await this.hashLocalBookFile(path);
    } catch (error) {
      if (this.isMissingFile(error)) return 'missing';
      throw error;
    }
    return actualHash === expectedHash ? 'verified' : 'invalid';
  }

  private async canUnlinkLocalBookAsset(bookId: string, hash: string): Promise<boolean> {
    const stageDirectory = this.localBookStageDirectory();
    const latestPending = await this.readPendingLocalImportIntentBookIds();
    return latestPending !== undefined &&
      !latestPending.has(bookId) &&
      !(await this.hasLiveActiveOrDeferredStageForHash(stageDirectory, hash));
  }

  /** Reconcile completed staged local books only against authoritative Core truth. */
  async reconcileAbandonedStagesWithCore(
    isBookExpected: (bookId: string) => Promise<boolean | undefined>,
  ): Promise<boolean> {
    const directory = this.localBookStageDirectory();
    const pendingIntentBookIds = await this.readPendingLocalImportIntentBookIds();
    return this.scanStageDirectory(false, true, async (stagePath: string, hash: string, ext: string): Promise<boolean> => {
      const bookId = `local:${hash}`;
      if (pendingIntentBookIds === undefined || pendingIntentBookIds.has(bookId)) {
        return false;
      }
      const expected = await isBookExpected(bookId);
      if (expected === true) {
        await ensureReaderHostDirectory(this.localBookAssetDirectory());
        const destination = `${this.localBookAssetDirectory()}/${hash}.${ext}`;
        const destinationState = await this.verifyDurableOriginal(destination, hash);
        if (destinationState === 'verified') {
          await this.unlinkIfPresent(stagePath);
          return true;
        }
        if (destinationState === 'missing') {
          await fileIo.moveFile(stagePath, destination);
          ReaderHostLocalBookAssets.removeStageDeferred(directory, stagePath.slice(directory.length + 1));
          return true;
        }
        const destinationStat = await fileIo.lstat(destination);
        if (destinationStat.isDirectory()) {
          hilog.warn(LOG_DOMAIN, 'Reader',
            'Retaining staged local book because existing destination is a directory: %{private}s',
            stagePath.slice(directory.length + 1));
          return false;
        }
        hilog.warn(LOG_DOMAIN, 'Reader',
          'Atomically replacing corrupted durable local book original during stage recovery: %{private}s',
          stagePath.slice(directory.length + 1));
        await fileIo.moveFile(stagePath, destination);
        ReaderHostLocalBookAssets.removeStageDeferred(directory, stagePath.slice(directory.length + 1));
        return true;
      }
      if (expected === false) {
        const stageName = stagePath.slice(directory.length + 1);
        if (ReaderHostLocalBookAssets.isStageActive(directory, stageName) ||
          ReaderHostLocalBookAssets.releasesDuringScan.get(directory)?.has(stageName) === true) {
          return false;
        }
        const latestPending = await this.readPendingLocalImportIntentBookIds();
        if (latestPending === undefined || latestPending.has(bookId)) {
          return false;
        }
        await this.unlinkIfPresent(stagePath);
        ReaderHostLocalBookAssets.removeStageDeferred(directory, stageName);
        return true;
      }
      return false;
    });
  }

  /** Scan retained `books/<hash>.source` files and remove only fail-closed reclaim-verified orphans. */
  async reconcileOrphanLocalBookAssetsWithCore(
    isBookExpected: (bookId: string) => Promise<boolean | undefined>,
  ): Promise<boolean> {
    const stageDirectory = this.localBookStageDirectory();
    const assetDirectory = this.localBookAssetDirectory();
    const lane = ReaderHostLocalBookAssets.stageScanLaneFor(stageDirectory);
    lane.pending += 1;
    return lane.serial.enqueue(async (): Promise<boolean> => {
      try {
        const pendingIntentBookIds = await this.readPendingLocalImportIntentBookIds();
        if (pendingIntentBookIds === undefined) return false;
        let entries: string[];
        try { entries = await fileIo.listFile(assetDirectory); }
        catch (error) {
          if (!this.isMissingFile(error)) throw error;
          return true;
        }
        let allClean = true;
        for (const name of entries) {
          const match = /^([0-9a-f]{64})\.source$/.exec(name);
          if (match === null) continue;
          const hash = match[1];
          const bookId = `local:${hash}`;
          const assetPath = `${assetDirectory}/${name}`;
          if (pendingIntentBookIds.has(bookId)) {
            allClean = false;
            continue;
          }
          try {
            if (await this.hasLiveActiveOrDeferredStageForHash(stageDirectory, hash)) {
              allClean = false;
              continue;
            }
            const stat = await fileIo.lstat(assetPath);
            if (!stat.isFile()) {
              allClean = false;
              continue;
            }
            const expected = await isBookExpected(bookId);
            if (expected === false) {
              if (!(await this.canUnlinkLocalBookAsset(bookId, hash))) {
                allClean = false;
                continue;
              }
              await this.unlinkIfPresent(assetPath);
            } else if (expected === undefined) {
              allClean = false;
            }
          } catch (error) {
            try {
              if (this.isMissingFile(error) && !(await fileIo.access(assetPath))) continue;
            } catch (_) { /* Keep original failure logged and deferred. */ }
            allClean = false;
            hilog.warn(LOG_DOMAIN, 'Reader', 'Local-book asset reconciliation deferred for %{private}s: %{private}s',
              name, errorMessageOf(error));
          }
        }
        return allClean;
      } finally {
        lane.pending -= 1;
      }
    });
  }

  private async readPendingLocalImportIntentBookIds(): Promise<Set<string> | undefined> {
    const dir = this.fixtureDirectory ?? readerHostFilesDirectory(this.context.filesDir);
    const intentPath = `${dir}/${READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE}`;
    let raw: string;
    try { raw = await fileIo.readText(intentPath); }
    catch (error) {
      if (this.isMissingFile(error)) return new Set();
      return undefined;
    }
    return parsePendingLocalImportIntentBookIds(raw);
  }

  private localBookStageDirectory(): string {
    return `${this.pendingLocalImportFinalizeDirectory()}/staging`;
  }

  private localBookAssetDirectory(): string {
    return `${this.pendingLocalImportFinalizeDirectory()}/books`;
  }

  private requireLocalBookHash(bookId: string): string {
    const match = /^local:([0-9a-f]{64})$/.exec(bookId);
    if (match === null) {
      throw new Error('Local book identity is not a SHA-256 content identity');
    }
    return match[1];
  }

  /**
   * A staged input is an internal capability, not a caller-supplied path.
   * Bind it to the content identity and the exact staging directory before
   * any move/unlink so a malformed in-process object cannot target another
   * app file through path traversal or cross-book substitution.
   */
  private requireLocalBookStagePath(input: LocalBookInput, hash: string): string {
    const path = input.stagedPath;
    const prefix = `${this.localBookStageDirectory()}/`;
    if (typeof path !== 'string' || !path.startsWith(prefix)) {
      throw new Error('Local book staging path is outside the app staging directory');
    }
    const name = path.slice(prefix.length);
    const match = /^[0-9]+-[0-9]+-([0-9a-f]{64})\.source$/.exec(name);
    if (match === null || match[1] !== hash) {
      throw new Error('Local book staging path does not match its content identity');
    }
    return path;
  }

  /** Return only the deterministic asset path emitted by this Host. */
  private requireLocalBookAssetPath(commit: LocalBookAssetCommit): string {
    const hash = this.requireLocalBookHash(commit.bookId);
    let extension: string;
    switch (commit.assetKind) {
      case 'source':
        extension = 'source';
        break;
      case 'epub':
        extension = 'epub';
        break;
      default:
        throw new Error('Local book rollback commit has no retained asset');
    }
    const expected = `${this.localBookAssetDirectory()}/${hash}.${extension}`;
    if (commit.path !== expected) {
      throw new Error('Local book rollback path does not match its content identity');
    }
    return expected;
  }

  private async unlinkIfPresent(path: string): Promise<void> {
    try { await fileIo.unlink(path); }
    catch (error) { if (!this.isMissingFile(error)) throw error; }
  }

  private isMissingFile(error: unknown): boolean {
    const code = (error as { code?: number | string } | undefined)?.code;
    return code === 13900002 || code === 'ENOENT';
  }

  private nextStagePath(): string {
    const directory = this.localBookStageDirectory();
    const timestamp = Date.now();
    let next = (ReaderHostLocalBookAssets.stageSequences.get(directory) ?? 0) + 1;
    const abandoned = ReaderHostLocalBookAssets.deferredStages.get(directory);
    // A clock change or immediate process restart can repeat a timestamp.
    while (abandoned !== undefined && Array.from(abandoned.keys()).some((name: string): boolean =>
      name === `${timestamp}-${next}.book` || name.startsWith(`${timestamp}-${next}-`))) next += 1;
    ReaderHostLocalBookAssets.stageSequences.set(directory, next);
    return `${directory}/${timestamp}-${next}.book`;
  }

  private pendingLocalImportFinalizeDirectory(): string {
    return `${this.fixtureDirectory ?? this.context.filesDir}/reader-import`;
  }

  private pendingLocalImportFinalizePath(): string {
    return `${this.pendingLocalImportFinalizeDirectory()}/pending-finalize-v1.json`;
  }

  private async readPendingLocalImportFinalizesUnsafe(): Promise<PendingLocalImportFinalize[]> {
    const path = this.pendingLocalImportFinalizePath();
    if (!(await fileIo.access(path))) {
      return [];
    }
    // Read through the bounded chunked path rather than readText: a replaced
    // file can never make startup allocate beyond the pre-checked limit.
    const raw = await readBoundedUtf8Document(
      path,
      ReaderHostLocalBookAssets.PendingLocalImportFinalizeMaxFileBytes,
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
      return this.decodePendingLocalImportFinalizeDocument(parsed);
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'ReaderHostAssets',
        'quarantining corrupt pending local import finalize queue: %{private}s', errorMessageOf(error));
      await fileIo.rename(path, `${path}.corrupt-${Date.now()}`).catch(async (): Promise<void> => {
        await fileIo.unlink(path).catch((): void => {});
      });
      return [];
    }
  }

  private decodePendingLocalImportFinalizeDocument(value: unknown): PendingLocalImportFinalize[] {
    if (!this.isJsonObject(value) || value['formatVersion'] !== ReaderHostLocalBookAssets.PendingLocalImportFinalizeFormatVersion ||
      !Array.isArray(value['entries']) || Object.keys(value).some((key: string): boolean =>
        key !== 'formatVersion' && key !== 'entries')) {
      throw new Error('pending local import finalize queue envelope is invalid');
    }
    const rawEntries = value['entries'] as unknown[];
    if (rawEntries.length > ReaderHostLocalBookAssets.PendingLocalImportFinalizeMaxEntries) {
      throw new Error('pending local import finalize queue has too many entries');
    }
    const entries: PendingLocalImportFinalize[] = [];
    const seen = new Set<string>();
    for (const rawEntry of rawEntries) {
      if (!this.isJsonObject(rawEntry) || Object.keys(rawEntry).some((key: string): boolean =>
        key !== 'transactionId' && key !== 'rollbackToken')) {
        throw new Error('pending local import finalize queue entry is invalid');
      }
      const transactionId = this.requirePendingFinalizeTransactionId(rawEntry['transactionId']);
      const rollbackToken = this.decodePendingLocalImportFinalizeToken(rawEntry['rollbackToken']);
      if (rollbackToken.transactionId !== transactionId || seen.has(transactionId)) {
        throw new Error('pending local import finalize queue transaction identity is invalid');
      }
      seen.add(transactionId);
      entries.push(rollbackToken);
    }
    return entries;
  }

  private decodePendingLocalImportFinalizeToken(value: unknown): PendingLocalImportFinalize {
    if (!this.isJsonObject(value) || value['kind'] !== 'localBook' ||
      Object.keys(value).some((key: string): boolean => key !== 'kind' && key !== 'token')) {
      throw new Error('pending local import finalize token kind is invalid');
    }
    const body = value['token'];
    if (!this.isJsonObject(body) || Object.keys(body).some((key: string): boolean =>
      key !== 'transactionId' && key !== 'journal')) {
      throw new Error('pending local import finalize token body is invalid');
    }
    const transactionId = this.requirePendingFinalizeTransactionId(body['transactionId']);
    if (!this.isJsonObject(body['journal'])) {
      throw new Error('pending local import finalize journal is invalid');
    }
    let encodedBytes: number;
    try {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) {
        throw new Error('pending local import finalize token is not serializable');
      }
      encodedBytes = new util.TextEncoder().encodeInto(serialized).length;
    } catch (_) {
      throw new Error('pending local import finalize token is not serializable');
    }
    if (encodedBytes <= 0 || encodedBytes > ReaderHostLocalBookAssets.PendingLocalImportFinalizeMaxTokenBytes) {
      throw new Error('pending local import finalize token exceeds its size limit');
    }
    return {
      transactionId,
      rollbackToken: value as JsonObject,
    };
  }

  private requirePendingFinalizeTransactionId(value: unknown): string {
    if (typeof value !== 'string' || value.length === 0 || value.trim() !== value ||
      new util.TextEncoder().encodeInto(value).length > 256 || /[\u0000-\u001f\u007f]/.test(value)) {
      throw new Error('pending local import finalize transaction id is invalid');
    }
    return value;
  }

  private isJsonObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private async writePendingLocalImportFinalizesUnsafe(entries: PendingLocalImportFinalize[]): Promise<void> {
    const payload = JSON.stringify({
      formatVersion: ReaderHostLocalBookAssets.PendingLocalImportFinalizeFormatVersion,
      entries: entries.map((entry: PendingLocalImportFinalize): JsonObject => ({
        transactionId: entry.transactionId,
        rollbackToken: entry.rollbackToken,
      })),
    });
    const encodedBytes = new util.TextEncoder().encodeInto(payload).length;
    if (encodedBytes <= 0 || encodedBytes > ReaderHostLocalBookAssets.PendingLocalImportFinalizeMaxFileBytes) {
      throw new Error('pending local import finalize queue exceeds its size limit');
    }
    await ensureReaderHostDirectory(this.pendingLocalImportFinalizeDirectory());
    await writeReaderAtomicUtf8File(
      this.pendingLocalImportFinalizePath(),
      payload,
      encodedBytes,
      'pending local import finalize queue write failed',
      'pending local import finalize queue write was incomplete',
    );
  }

  private async withPendingFinalizeWrite(operation: () => Promise<void>): Promise<void> {
    const previous = this.pendingFinalizeWriteTail;
    let release: (() => void) | undefined = undefined;
    this.pendingFinalizeWriteTail = new Promise<void>((resolve: () => void): void => {
      release = resolve;
    });
    await previous;
    try {
      await operation();
    } finally {
      if (release !== undefined) {
        release();
      }
    }
  }
}
