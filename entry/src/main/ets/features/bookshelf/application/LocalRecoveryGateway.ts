import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import fileIo from '@ohos.file.fs';
import fileUri from '@ohos.file.fileuri';
import util from '@ohos.util';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { JsonObject } from '@reader/core-harmony';
import { ReaderRuntimeOwner, type ReaderLiveDatabaseProof } from '../../../app/ReaderRuntimeOwner';
import { quarantineCorruptSnapshotFile, replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { isReaderLocalBookFileName } from '../../../app/ReaderLocalBookFormatAdmission';
import {
  clearQuarantinedSystemMigrationManifest,
  hasQuarantinedSystemMigrationManifest,
  systemMigrationPendingDirectory,
} from '../../../backup/ReaderSystemMigrationFiles';
import {
  applicationFilesDirOf,
  moduleLocalRecoveryDirectory,
  openAndStatReadOnly,
} from '../../../platform/storage/ReaderSandboxTopology';
import {
  detectRecoveryFileFormat, LOCAL_RECOVERY_MAX_BYTES, LocalRecoveryFileError, openPlainRecoveryFile,
  openRecoveryFile, recoveryCopyBytes, recoveryDigest, recoveryHashFile, recoveryOutput, recoveryRead,
  recoveryReserve, recoveryText, recoveryUtf8, recoveryVisitFile, recoveryWithFile, sealPlainRecoveryFile,
  sealRecoveryFile, selectRecoveryDocument,
} from '../../../platform/backup/LocalRecoveryFile';
import {
  LOCAL_RECOVERY_ENCRYPTED_ENVELOPE_BYTES,
  LOCAL_RECOVERY_PLAIN_ENVELOPE_BYTES,
  type LocalRecoveryOutcomeState,
  type LocalRecoveryRollbackDecision,
  readLocalRecoveryFileErrorReason,
  resolveCoreRecoveryPassphrase,
} from '../../../common/LocalRecoveryFormat';
export type { LocalRecoveryRollbackDecision };

export interface LocalRecoveryRollbackOptions {
  confirmDiscardChanges?: boolean;
  expectedLiveProof?: LocalRecoveryLiveDatabaseProof;
}

export interface LocalRecoveryOutcome {
  state: LocalRecoveryOutcomeState;
  included?: number;
  missing?: number;
  rollbackSuperseded?: boolean;
  rollbackKeptCurrent?: boolean;
  rollbackDecision?: LocalRecoveryRollbackDecision;
  rollbackReobservedProof?: LocalRecoveryLiveDatabaseProof;
}

export interface LocalRecoveryPending {
  action: 'restore' | 'rollback' | 'system';
  needsPassphrase: boolean;
}

export type LocalRecoveryArchiveReceiver = (destination: string) => Promise<boolean>;
export type LocalRecoveryArchiveConsumer = (path: string, sha256: string, size: number) => Promise<boolean>;

interface MetadataIdentity {
  libraryId?: string;
  createdAt?: number;
}

interface MetadataBytes {
  packageSha256: string;
  businessSha256?: string;
  content: string;
}

interface Original {
  sha256: string;
  byteLength: number;
  sourceFormat: string;
}

export interface LocalRecoveryArchiveProof extends MetadataIdentity {
  includedOriginals: string[];
}

export interface WebDavCapturedBook extends Original { path: string; }

export interface WebDavSkippedOriginal {
  sha256: string;
  sourceFormat: string;
  reason: string;
}

type LocalOriginalSkipCode =
  | 'notRegularFile'
  | 'sizeChanged'
  | 'digestMismatch'
  | 'permissionDenied'
  | 'ioError'
  | 'missing'
  | 'tooLarge'
  | 'rejected';

const LOCAL_ORIGINAL_SKIP_LABELS: ReadonlyMap<LocalOriginalSkipCode, string> = new Map<LocalOriginalSkipCode, string>([
  ['notRegularFile', '非普通文件'],
  ['sizeChanged', '文件大小已变化'],
  ['digestMismatch', '内容校验不一致'],
  ['permissionDenied', '无读取权限'],
  ['ioError', '读取失败'],
  ['missing', '文件缺失'],
  ['tooLarge', '文件超过大小限制'],
  ['rejected', '文件不可读'],
]);

export interface WebDavMetadataCapture extends MetadataIdentity, MetadataBytes {
  kind: 'captured';
  books: WebDavCapturedBook[];
  skippedOriginals?: WebDavSkippedOriginal[];
}

export interface LocalRecoveryExportCapture extends MetadataBytes { localOriginals: unknown; }

export interface LocalRecoveryExportPort {
  readonly filesDir: string;
  capture(passphrase: string): Promise<LocalRecoveryExportCapture>;
  retainedLocalBookSourcePath(bookId: string, current: () => boolean): Promise<string | undefined>;
}

interface Row {
  bookId: string;
  original: Original | null;
  included: boolean;
}

interface Archive extends MetadataBytes, MetadataIdentity { rows: Row[]; }
interface BundleIdentity { bundleSha256: string; packageSha256?: string; }
interface Preview extends BundleIdentity { packageSha256: string; }

export type LocalRecoveryLiveDatabaseProof = ReaderLiveDatabaseProof;
export type LocalRecoveryLiveDatabaseObserver = () => Promise<LocalRecoveryLiveDatabaseProof | undefined>;

interface Journal extends Preview {
  schemaVersion: number;
  operationId: string;
  rollbackKind: 'physical' | 'portable';
  rollbackId?: string;
  rollbackSha256: string;
  rollbackLiveDb?: LocalRecoveryLiveDatabaseProof;
  rollbackRequested?: boolean;
  rollbackDispatched?: true;
  rollbackOperationId?: string;
  rollbackDispatchLiveDb?: LocalRecoveryLiveDatabaseProof;
  rollbackCompleted?: true;
  rollbackStatus?: 'current' | 'historical';
  postApplyLiveDb?: LocalRecoveryLiveDatabaseProof;
  liveProofContinuityBroken?: true;
  origin?: 'system';
  unprotected?: true;
}

type Admission = () => Promise<void>;
type RecoverResult = LocalRecoveryOutcome | WebDavMetadataCapture;
interface MetadataCommit { committed: boolean; currentOwner: boolean; dispatched: boolean; }
type ResourceStatusResult =
  | { owner: 'current'; receipt: JsonObject }
  | { owner: 'historical'; finalized: boolean };
type ResourceRestoreOutcome =
  | { kind: 'alreadyFinalized'; writeGeneration?: string }
  | { kind: 'restored'; writeGeneration?: string }
  | { kind: 'retiredOwner' };
const ALWAYS_CURRENT = (): boolean => true;

const SUPPORTED_PHYSICAL_BACKUP_FORMATS: ReadonlyMap<string, number> = new Map<string, number>([
  ['library47', 47],
  ['library48', 48],
  ['library49', 49],
  ['library50', 50],
  ['library51', 51],
]);

const MAX_HEADER_BYTES = 28 * 1024 * 1024;
const MAX_ORIGINAL_BYTES = 64 * 1024 * 1024;
const MAX_ORIGINALS = 10000;
const HASH = /^[a-f0-9]{64}$/;
const LIBRARY_ID = /^[a-f0-9]{32}$/;
const WRITE_GENERATION = /^[0-9]{1,20}:[a-f0-9]{64}$/;
const MAX_ROLLBACK_OPERATION_ID_BYTES = 128;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;
const PACKAGE_REQUEST_TIMEOUT_MS = 120_000;
const LOG_DOMAIN = 0x5244;

function isPhysicalRestoreLiveProofStaleError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { event?: { error?: { code?: unknown; details?: unknown } } };
  const coreError = candidate.event?.error;
  if (coreError?.code !== 'INVALID_PARAMS') return false;
  const details = coreError.details;
  if (typeof details !== 'object' || details === null || Array.isArray(details)) return false;
  const record = details as Record<string, unknown>;
  return record['reason'] === 'physicalRestoreLiveProofStale' && record['recoverable'] === true;
}

function systemRecoveryOperationId(digest: string): string {
  return `quarantined-v1-${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-` +
    `${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
}

function isSystemRecovery(journal: Journal): boolean {
  // Accept the pre-origin journal format using its exact deterministic owner.
  return journal.origin === 'system' || journal.operationId === systemRecoveryOperationId(journal.bundleSha256);
}

export class LocalRecoveryJournalCorruptError extends Error {
  constructor(message: string = '本地恢复记录已损坏并隔离，请核对后再试') {
    super(message);
    this.name = 'LocalRecoveryJournalCorruptError';
  }
}

interface RecoveryDirectoryState {
  busy: boolean;
  cleanup?: Promise<void>;
}

export class LocalRecoveryGateway {
  private static readonly active = new Map<string, RecoveryDirectoryState>();
  private preview: Preview | undefined;
  private candidateSha256: string | undefined;
  private readonly runtime: ReaderRuntimeOwner | undefined;
  private readonly exportPort: LocalRecoveryExportPort | undefined;
  private readonly liveDatabaseObserver: LocalRecoveryLiveDatabaseObserver | undefined;
  private readonly filesDir: string;
  private readonly applicationFilesDir: string;
  private readonly directory: string;

  constructor(runtime?: ReaderRuntimeOwner, exportPort?: LocalRecoveryExportPort,
    liveDatabaseObserver?: LocalRecoveryLiveDatabaseObserver) {
    this.exportPort = exportPort;
    this.liveDatabaseObserver = liveDatabaseObserver;
    this.runtime = exportPort === undefined ? runtime ?? ReaderRuntimeOwner.current() : undefined;
    const abilityContext = exportPort === undefined ? this.requireRuntime().getUIAbilityContext() : undefined;
    this.filesDir = exportPort?.filesDir ?? abilityContext!.filesDir;
    this.applicationFilesDir = exportPort?.filesDir ?? applicationFilesDirOf(abilityContext!);
    const directory = exportPort?.filesDir ?? readerHostFilesDirectory(this.filesDir);
    this.directory = moduleLocalRecoveryDirectory(directory);
  }

  hasQuarantinedSystemMigration(): Promise<boolean> {
    return hasQuarantinedSystemMigrationManifest(systemMigrationPendingDirectory(this.applicationFilesDir));
  }

  async discardQuarantinedSystemMigration(): Promise<boolean> {
    const cleared = await clearQuarantinedSystemMigrationManifest(systemMigrationPendingDirectory(this.applicationFilesDir));
    try {
      AppStorage.setOrCreate('readerSystemMigrationState', 'none');
    } catch (_) {
      /* Non-ArkUI host tests do not mount AppStorage. */
    }
    return cleared;
  }

  async canKeepCurrentLibrary(): Promise<boolean> {
    const journal = await this.readJournal();
    return journal !== undefined && this.allowsKeepCurrentLibrary(journal) && journal.rollbackCompleted !== true;
  }

  async hasQuarantinedRecoveryJournal(): Promise<boolean> {
    if (await this.pending()) return false;
    return this.hasQuarantinedJournal();
  }

  async discardQuarantinedRecoveryJournal(): Promise<void> {
    const directory = this.directory;
    const state = LocalRecoveryGateway.directoryState(directory);
    if (state.busy) return;
    state.busy = true;
    try {
      const pendingCleanup = state.cleanup;
      if (pendingCleanup !== undefined) {
        await pendingCleanup.catch((): void => {
          hilog.warn(LOG_DOMAIN, 'Reader', 'LocalRecoveryGateway prior cleanup failed before discarding quarantined journal');
        });
      }
      if (await this.pending()) return;
      const corruptEntries: string[] = [];
      try {
        for (const entry of await fileIo.listFile(this.directory)) {
          if (entry.startsWith('restore.json.corrupt-')) corruptEntries.push(entry);
        }
      } catch (error) {
        if (!this.isMissingFile(error)) throw error;
      }
      if (corruptEntries.length === 0) return;
      // Remove unaccepted staging bytes before the corrupt marker so partial failures remain retryable.
      await this.unlink(this.candidatePath());
      await this.unlink(this.packagePath());
      await this.unlink(this.rollbackPath());
      for (const entry of corruptEntries) {
        await this.unlink(`${this.directory}/${entry}`);
      }
      await this.syncDirectory();
    } finally {
      state.busy = false;
      LocalRecoveryGateway.releaseIfIdle(directory, state);
    }
  }

  private pending(): Promise<boolean> { return fileIo.access(this.journalPath()); }

  async pendingRecovery(): Promise<LocalRecoveryPending | undefined> {
    const journal = await this.readJournal();
    if (journal === undefined) return undefined;
    const system = isSystemRecovery(journal);
    return { action: system ? 'system' : journal.rollbackRequested ? 'rollback' : 'restore',
      needsPassphrase: !system && journal.unprotected !== true };
  }

  private static directoryState(directory: string): RecoveryDirectoryState {
    let state = LocalRecoveryGateway.active.get(directory);
    if (state === undefined) {
      state = { busy: false };
      LocalRecoveryGateway.active.set(directory, state);
    }
    return state;
  }

  private static releaseIfIdle(directory: string, state: RecoveryDirectoryState): void {
    if (!state.busy && state.cleanup === undefined && LocalRecoveryGateway.active.get(directory) === state) {
      LocalRecoveryGateway.active.delete(directory);
    }
  }

  clearPreview(): void {
    this.preview = undefined;
    this.candidateSha256 = undefined;
    const directory = this.directory;
    const existing = LocalRecoveryGateway.active.get(directory);
    if (existing?.busy === true) return;
    const state = existing ?? LocalRecoveryGateway.directoryState(directory);
    const previous = state.cleanup ?? Promise.resolve();
    const stillIdle = (): boolean => !state.busy &&
      this.preview === undefined && this.candidateSha256 === undefined;
    const task = previous
      .catch((): void => {})
      .then(async (): Promise<void> => {
        if (!stillIdle()) return;
        try {
          if (!(await fileIo.access(directory))) return;
          if (!stillIdle()) return;
          await this.clearUnaccepted(stillIdle);
        } catch (error) {
          if (this.isMissingFile(error)) return;
          const reason = error instanceof LocalRecoveryFileError
            ? error.reason
            : readLocalRecoveryFileErrorReason(error);
          if (reason === 'cancelled') return;
          hilog.warn(LOG_DOMAIN, 'Reader', 'LocalRecoveryGateway idle preview cleanup deferred');
        }
      });
    state.cleanup = task;
    void task.finally((): void => {
      if (state.cleanup === task) {
        state.cleanup = undefined;
        LocalRecoveryGateway.releaseIfIdle(directory, state);
      }
    });
  }

  async discardCandidate(): Promise<void> {
    const directory = this.directory;
    const state = LocalRecoveryGateway.directoryState(directory);
    if (state.busy) return;
    state.busy = true;
    try {
      this.candidateSha256 = undefined;
      const pendingCleanup = state.cleanup;
      if (pendingCleanup !== undefined) {
        await pendingCleanup.catch((): void => {
          hilog.warn(LOG_DOMAIN, 'Reader', 'LocalRecoveryGateway prior cleanup failed before discarding candidate');
        });
      }
      const stillIdle = (): boolean => this.preview === undefined && this.candidateSha256 === undefined;
      if (!stillIdle()) return;
      await this.unlink(this.candidatePath());
      // When no restore journal or quarantined journal owns pending.readerbackup, discard the
      // single-slot staging package as well; when either exists, always keep it (S-P0-3).
      if (stillIdle() && !(await this.pending()) && !(await this.hasQuarantinedJournal())) {
        await this.unlink(this.packagePath());
      }
    } finally {
      state.busy = false;
      LocalRecoveryGateway.releaseIfIdle(directory, state);
    }
  }

  exportPackage(passphrase: string, current: () => boolean): Promise<LocalRecoveryOutcome> {
    return this.exportStagedPackage(passphrase, true, async (path, sha256): Promise<boolean> => {
      const uri = await selectRecoveryDocument(this.requireRuntime().getUIAbilityContext(), true);
      if (uri === undefined) return false;
      this.checkCurrent(current);
      await this.copyArchive(path, uri, ALWAYS_CURRENT, sha256);
      if (await recoveryHashFile(uri) !== sha256) this.reject();
      return true;
    }, current, true);
  }

  captureForWebDav(passphrase: string, includeOriginals: boolean,
    current: () => boolean): Promise<WebDavMetadataCapture | LocalRecoveryOutcome> {
    return this.perform(passphrase, async (): Promise<WebDavMetadataCapture | LocalRecoveryOutcome> => {
      if (await this.blocksExport()) return { state: 'interrupted' };
      const archive = await this.captureForExport(passphrase, true);
      const books = new Map<string, WebDavCapturedBook>();
      const skippedOriginals = new Map<string, WebDavSkippedOriginal>();
      for (const row of includeOriginals ? archive.rows : []) {
        this.checkCurrent(current);
        const original = row.original;
        if (original === null || books.has(original.sha256) || skippedOriginals.has(original.sha256) ||
          !this.canMaterialize(original)) continue;
        const resolved = await this.findVerifiedOriginal(
          original,
          (target: Original): Promise<string | undefined> => this.retained(target, current),
          current,
        );
        if (resolved.path !== undefined) {
          books.set(original.sha256, { path: resolved.path, sha256: original.sha256,
            byteLength: original.byteLength, sourceFormat: original.sourceFormat });
        } else if (resolved.skipReason !== undefined) {
          skippedOriginals.set(original.sha256, {
            sha256: original.sha256, sourceFormat: original.sourceFormat, reason: resolved.skipReason,
          });
          hilog.warn(LOG_DOMAIN, 'Reader', 'LocalRecoveryGateway skipped unreadable original: %{public}s', resolved.skipReason);
        }
      }
      const captured: WebDavMetadataCapture = {
        kind: 'captured', packageSha256: archive.packageSha256, businessSha256: archive.businessSha256,
        content: archive.content, libraryId: archive.libraryId, createdAt: archive.createdAt, books: Array.from(books.values()),
      };
      if (skippedOriginals.size > 0) captured.skippedOriginals = Array.from(skippedOriginals.values());
      return captured;
    });
  }

  stageWebDavBackup(passphrase: string, content: string, packageSha256: string,
    availableOriginals: Map<string, string>, current: () => boolean): Promise<LocalRecoveryOutcome> {
    return this.perform(passphrase, async (work): Promise<LocalRecoveryOutcome> => {
      if (!await this.beginPreview(current)) return { state: 'interrupted' };
      const inspection = await this.inspectCore(content, packageSha256, passphrase, true);
      const archive: Archive = { content, packageSha256, rows: inspection.rows };
      const staged = `${work}/selected.readerbackup`;
      await this.writeArchive(staged, archive, passphrase, 2, current,
        (original: Original): Promise<string | undefined> => Promise.resolve(availableOriginals.get(original.sha256)));
      return this.publish(staged, await recoveryHashFile(staged), current, archive);
    });
  }

  exportStagedPackage(passphrase: string, includeOriginals: boolean, consume: LocalRecoveryArchiveConsumer,
    current: () => boolean, allowEmptyPassphrase: boolean = false): Promise<LocalRecoveryOutcome> {
    return this.perform(passphrase, async (work): Promise<LocalRecoveryOutcome> => {
      if (await this.blocksExport()) return { state: 'interrupted' };
      const archive = await this.captureForExport(resolveCoreRecoveryPassphrase(passphrase));
      const path = `${work}/export.readerbackup`;
      await this.writeArchive(path, archive, passphrase, 1, current, includeOriginals ?
        (original: Original): Promise<string | undefined> => this.retained(original, current) : undefined);
      this.checkCurrent(current);
      return await consume(path, await recoveryHashFile(path), (await fileIo.stat(path)).size) ?
        this.outcome('exported', archive.rows) : { state: 'cancelled' };
    }, allowEmptyPassphrase);
  }

  private async blocksExport(): Promise<boolean> {
    const pending = await this.pendingRecovery();
    return pending !== undefined && pending.action !== 'system';
  }

  private retained(original: Original, current: () => boolean): Promise<string | undefined> {
    return (this.exportPort ?? this.requireRuntime().localBooks)
      .retainedLocalBookSourcePath(`local:${original.sha256}`, current);
  }

  private async copyArchive(source: string, destination: string, current: () => boolean, sha256?: string,
    size?: number): Promise<void> {
    await recoveryOutput(destination, async (emit): Promise<void> => {
      const verified = await recoveryVisitFile(source, emit, current, size);
      if (sha256 !== undefined && verified !== sha256) this.reject();
    });
  }

  private async pickArchive(destination: string, current: () => boolean): Promise<boolean> {
    const source = await selectRecoveryDocument(this.requireRuntime().getUIAbilityContext(), false);
    if (source === undefined) return false;
    this.checkCurrent(current);
    const size = await this.archiveSize(source);
    await recoveryReserve(this.directory, 3 * size);
    await this.copyArchive(source, destination, current, undefined, size);
    return true;
  }

  private async archiveSize(path: string): Promise<number> {
    return openAndStatReadOnly(
      path,
      async (_file, stat): Promise<number> => {
        if (!Number.isSafeInteger(stat.size) || stat.size <= 0) this.reject();
        if (stat.size > LOCAL_RECOVERY_MAX_BYTES) throw new LocalRecoveryFileError('tooLarge');
        return stat.size;
      },
      () => new LocalRecoveryFileError('rejected'),
    );
  }

  private async writeArchive(path: string, archive: Archive, password: string, stagingMultiplier: number,
    current: () => boolean, find?: (original: Original) => Promise<string | undefined>): Promise<void> {
    const originals = new Map<string, string>();
    let originalsBytes = 0;
    for (const row of archive.rows) {
      this.checkCurrent(current);
      const original = row.original;
      if (find === undefined || original === null || !this.canMaterialize(original)) continue;
      const resolved = await this.findVerifiedOriginal(original, find, current);
      if (resolved.path === undefined) {
        if (resolved.skipReason !== undefined) {
          hilog.warn(LOG_DOMAIN, 'Reader', 'LocalRecoveryGateway skipped unreadable original during export: %{public}s', resolved.skipReason);
        }
        continue;
      }
      row.included = true;
      originals.set(row.bookId, resolved.path);
      // `.readerbackup` writes one payload per included row without SHA-256 deduplication.
      originalsBytes += original.byteLength;
    }
    const header = recoveryUtf8(JSON.stringify(archive));
    if (header.length > MAX_HEADER_BYTES) throw new LocalRecoveryFileError('tooLarge');
    const envelopeBytes = password === ''
      ? LOCAL_RECOVERY_PLAIN_ENVELOPE_BYTES
      : LOCAL_RECOVERY_ENCRYPTED_ENVELOPE_BYTES;
    const totalBytes = header.length + originalsBytes + envelopeBytes;
    if (totalBytes > LOCAL_RECOVERY_MAX_BYTES) throw new LocalRecoveryFileError('tooLarge');
    await recoveryReserve(this.directory, totalBytes * stagingMultiplier);
    const size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, header.length);
    const emitArchive = async (emit: (bytes: Uint8Array) => Promise<void>): Promise<void> => {
      await emit(size);
      await emit(header);
      for (const row of archive.rows) {
        const retained = originals.get(row.bookId);
        if (retained !== undefined && row.original !== null &&
          await recoveryVisitFile(retained, emit, current, row.original.byteLength) !== row.original.sha256) this.reject();
      }
    };
    if (password === '') await sealPlainRecoveryFile(path, emitArchive);
    else await sealRecoveryFile(path, password, emitArchive);
  }

  private async findVerifiedOriginal(
    original: Original,
    find: (target: Original) => Promise<string | undefined>,
    current: () => boolean,
  ): Promise<{ path?: string; skipReason?: string }> {
    let path: string | undefined;
    try {
      path = await find(original);
    } catch (error) {
      this.checkCurrent(current);
      const code = this.classifyOriginalReadError(error);
      if (code === undefined) throw error;
      return { skipReason: LOCAL_ORIGINAL_SKIP_LABELS.get(code) };
    }
    this.checkCurrent(current);
    if (path === undefined) return {};
    const skipCode = await this.verifiedOriginalSkipCode(path, original);
    this.checkCurrent(current);
    return skipCode === undefined ? { path } : { skipReason: LOCAL_ORIGINAL_SKIP_LABELS.get(skipCode) };
  }

  private async verifiedOriginal(path: string, original: Original): Promise<boolean> {
    return (await this.verifiedOriginalSkipCode(path, original)) === undefined;
  }

  private async verifiedOriginalSkipCode(path: string, original: Original): Promise<LocalOriginalSkipCode | undefined> {
    try {
      const stat = await fileIo.lstat(path);
      if (!stat.isFile()) return 'notRegularFile';
      if (stat.size !== original.byteLength) return 'sizeChanged';
      if (await recoveryHashFile(path) !== original.sha256) return 'digestMismatch';
      return undefined;
    } catch (error) {
      const code = this.classifyOriginalReadError(error);
      if (code === undefined) throw error;
      return code;
    }
  }

  private classifyOriginalReadError(error: unknown): LocalOriginalSkipCode | undefined {
    const recoveryReason = error instanceof LocalRecoveryFileError
      ? error.reason
      : readLocalRecoveryFileErrorReason(error);
    if (recoveryReason === 'cancelled') return undefined;
    if (recoveryReason === 'tooLarge') return 'tooLarge';
    if (recoveryReason === 'rejected') return 'rejected';
    const code = (error as { code?: number | string } | undefined)?.code;
    if (code === 13900001 || code === 13900012 || code === 'EACCES' || code === 'EPERM') return 'permissionDenied';
    if (code === 13900005 || code === 'EIO') return 'ioError';
    if (code === 13900002 || code === 'ENOENT') return 'missing';
    if (code === 13900019 || code === 'EISDIR' || code === 13900018 || code === 'ENOTDIR') return 'notRegularFile';
    return undefined;
  }

  private async publish(staged: string, bundleSha256: string, current: () => boolean, archive?: Archive): Promise<LocalRecoveryOutcome> {
    this.checkCurrent(current);
    await this.movePublished(staged, archive === undefined ? this.candidatePath() : this.packagePath());
    if (!current()) {
      await this.clearUnaccepted();
      return { state: 'cancelled' };
    }
    if (archive === undefined) {
      this.candidateSha256 = bundleSha256;
      return { state: 'passphraseRequired' };
    }
    this.preview = { packageSha256: archive.packageSha256, bundleSha256 };
    return this.outcome('preview', archive.rows);
  }

  inspectLocalFile(current: () => boolean): Promise<LocalRecoveryOutcome> {
    return this.perform('', async (work): Promise<LocalRecoveryOutcome> => {
      if (!await this.beginPreview(current)) return { state: 'interrupted' };
      const staged = `${work}/selected.readerbackup`;
      if (!await this.pickArchive(staged, current)) return { state: 'cancelled' };
      this.checkCurrent(current);
      const sha256 = await recoveryHashFile(staged);
      const format = await detectRecoveryFileFormat(staged);
      if (format === 'encrypted') return this.publish(staged, sha256, current);
      if (format === 'plain') return this.previewArchive(staged, work, '', sha256, current);
      return { state: 'rejected' };
    }, true);
  }

  unlockCandidatePackage(passphrase: string, current: () => boolean): Promise<LocalRecoveryOutcome> {
    return this.perform(passphrase, async (work): Promise<LocalRecoveryOutcome> => {
      if (await this.pending() || await this.hasQuarantinedJournal()) return { state: 'interrupted' };
      const expected = this.candidateSha256;
      const candidate = this.candidatePath();
      if (expected === undefined || !await fileIo.access(candidate)) this.reject();
      this.checkCurrent(current);
      if (await recoveryHashFile(candidate) !== expected) this.reject();
      const archive = await this.open(candidate, work, passphrase, current);
      const outcome = await this.publish(candidate, expected, current, archive);
      this.candidateSha256 = undefined;
      return outcome;
    });
  }

  private async beginPreview(current: () => boolean): Promise<boolean> {
    if (await this.pending() || await this.hasQuarantinedJournal()) return false;
    this.clearPreview();
    await this.clearUnaccepted();
    this.checkCurrent(current);
    return true;
  }

  private async previewArchive(path: string, work: string, passphrase: string, sha256: string,
    current: () => boolean): Promise<LocalRecoveryOutcome> {
    return this.publish(path, sha256, current, await this.open(path, work, passphrase, current));
  }

  /** Resume only the deterministic operation for these exact migrated bytes. */
  restoreSystemStagedPackage(passphrase: string, bundleSha256: string, receive: LocalRecoveryArchiveReceiver,
    current: () => boolean): Promise<LocalRecoveryOutcome> {
    return this.perform(passphrase, async (work): Promise<LocalRecoveryOutcome> => {
      if (!HASH.test(bundleSha256)) this.reject();
      this.checkCurrent(current);
      const admit = async (): Promise<void> => this.checkCurrent(current);
      const operationId = systemRecoveryOperationId(bundleSha256);
      const held = await this.readJournal();
      if (held !== undefined) {
        if (!isSystemRecovery(held) || held.operationId !== operationId || held.bundleSha256 !== bundleSha256 ||
          held.rollbackRequested === true) return { state: 'interrupted' };
        const archive = await this.open(this.packagePath(), work, passphrase, current, held);
        return this.apply(work, archive, held, passphrase, undefined, current);
      }
      const path = `${work}/system.readerbackup`;
      if (!await receive(path)) return { state: 'cancelled' };
      const archive = await this.open(path, work, passphrase, current, { bundleSha256 });
      const status = await this.parentStatus(operationId, archive.packageSha256, current);
      this.checkCurrent(current);
      if (status === 'committedHistorical') return { state: 'restoredHistorical' };
      if (status !== 'missing' && status !== 'committedCurrent') return { state: 'interrupted' };
      return this.accept(work, archive, bundleSha256, passphrase, admit, operationId, path, current);
    });
  }

  applyPackage(passphrase: string, admit?: Admission): Promise<LocalRecoveryOutcome> {
    const preview = this.preview;
    return this.perform(passphrase, async (work): Promise<LocalRecoveryOutcome> => {
      if (await this.pending() || await this.hasQuarantinedJournal()) return { state: 'interrupted' };
      if (preview === undefined) return { state: 'rejected' };
      const archive = await this.openPending(work, passphrase, preview);
      return this.accept(work, archive, preview.bundleSha256, passphrase, async (): Promise<void> => {
        this.checkCurrent((): boolean => this.preview === preview);
        await admit?.();
      });
    }, true);
  }

  private async accept(work: string, archive: Archive, bundleSha256: string, passphrase: string,
    admit: Admission, systemId?: string, staged?: string, current?: () => boolean): Promise<LocalRecoveryOutcome> {
    await this.checkOriginalsReadable(work, archive, current);
    await admit();
    if (staged !== undefined) {
      await this.clearUnaccepted(current);
      this.checkCurrent(current);
      await this.movePublished(staged, this.packagePath());
    }
    const journal = await this.prepareJournal(archive.packageSha256, bundleSha256, passphrase, systemId, current);
    if (systemId !== undefined) journal.origin = 'system';
    await admit();
    this.checkCurrent(current);
    await this.saveJournal(journal);
    this.preview = undefined;
    return this.apply(work, archive, journal, passphrase, undefined, current);
  }

  resumePackage(passphrase: string, admit?: Admission): Promise<LocalRecoveryOutcome> {
    return this.continuePackage(passphrase, false, admit);
  }

  rollbackPackage(passphrase: string, admit?: Admission, options?: LocalRecoveryRollbackOptions): Promise<LocalRecoveryOutcome> {
    return this.continuePackage(passphrase, true, admit, options);
  }

  preparePhysicalRollbackConfirmation(passphrase: string, admit?: Admission): Promise<LocalRecoveryOutcome> {
    return this.runPhysicalRollbackDecision(passphrase, admit, false, (): Promise<LocalRecoveryOutcome> =>
      this.reobserveLiveProofOutcome());
  }

  private async reobserveLiveProofOutcome(): Promise<LocalRecoveryOutcome> {
    const reobservedProof = await this.observeLiveDatabaseProof();
    if (!this.validLiveDatabaseProof(reobservedProof)) return { state: 'interrupted' };
    return {
      state: 'interrupted',
      rollbackDecision: 'liveProofStale',
      rollbackReobservedProof: reobservedProof,
    };
  }

  keepCurrentLibrary(passphrase: string, admit?: Admission): Promise<LocalRecoveryOutcome> {
    return this.runPhysicalRollbackDecision(passphrase, admit, true, async (): Promise<LocalRecoveryOutcome> => {
      await this.finishJournal();
      return { state: 'cancelled', rollbackKeptCurrent: true };
    });
  }

  private allowsKeepCurrentLibrary(journal: Journal): boolean {
    return !isSystemRecovery(journal) &&
      journal.rollbackKind === 'physical' &&
      (journal.rollbackDispatched === true || journal.rollbackRequested === true);
  }

  private runPhysicalRollbackDecision(
    passphrase: string,
    admit: Admission | undefined,
    allowRequestedOnly: boolean,
    action: () => Promise<LocalRecoveryOutcome>,
  ): Promise<LocalRecoveryOutcome> {
    return this.perform(passphrase, async (work): Promise<LocalRecoveryOutcome> => {
      const journal = await this.readJournal();
      if (journal === undefined) return { state: 'cancelled' };
      const eligible = allowRequestedOnly
        ? this.allowsKeepCurrentLibrary(journal)
        : !isSystemRecovery(journal) && journal.rollbackKind === 'physical' && journal.rollbackDispatched === true;
      if (!eligible) {
        return { state: 'interrupted' };
      }
      if ((journal.unprotected === true) !== (passphrase.length === 0)) this.reject();
      if (journal.unprotected !== true) {
        await this.openPending(work, passphrase, journal);
      }
      await admit?.();
      if (journal.rollbackCompleted === true) {
        await this.finishJournal();
        return this.rollbackOutcome(journal);
      }
      return action();
    }, true);
  }

  private continuePackage(passphrase: string, rollback: boolean, admit?: Admission,
    options?: LocalRecoveryRollbackOptions): Promise<LocalRecoveryOutcome> {
    return this.perform(passphrase, async (work): Promise<LocalRecoveryOutcome> => {
      const journal = await this.readJournal();
      if (journal === undefined) return { state: 'cancelled' };
      if (isSystemRecovery(journal)) return { state: 'interrupted' };
      if ((journal.unprotected === true) !== (passphrase.length === 0)) this.reject();
      if (journal.rollbackRequested === true) {
        if (journal.rollbackKind === 'physical' && journal.unprotected !== true) {
          await this.openPending(work, passphrase, journal);
        }
        return this.rollback(work, journal, passphrase, admit, undefined, options);
      }
      if (rollback) {
        // Authenticate before publishing the user's compensating choice.
        const portable = journal.rollbackKind === 'portable' ? await this.loadPortableRollback(journal, passphrase) : undefined;
        if (portable === undefined) await this.openPending(work, passphrase, journal);
        await admit?.();
        if (journal.rollbackKind === 'portable') {
          journal.rollbackRequested = true;
          await this.saveJournal(journal);
        }
        return this.rollback(work, journal, passphrase, admit, portable, options);
      }
      if (journal.rollbackKind === 'portable' && await recoveryHashFile(this.rollbackPath()) !== journal.rollbackSha256)
        throw new Error('Core rollback snapshot changed');
      return this.apply(work, await this.openPending(work, passphrase, journal), journal, passphrase, admit);
    }, true);
  }

  private async loadPortableRollback(journal: Journal, passphrase: string): Promise<Archive> {
    if (await recoveryHashFile(this.rollbackPath()) !== journal.rollbackSha256) this.reject();
    return this.inspectCore(await fileIo.readText(this.rollbackPath()), journal.rollbackSha256, resolveCoreRecoveryPassphrase(passphrase));
  }

  private async rollback(work: string, journal: Journal, passphrase: string, admit?: Admission,
    portable?: Archive, options?: LocalRecoveryRollbackOptions): Promise<LocalRecoveryOutcome> {
    await admit?.();
    if (journal.rollbackCompleted === true) {
      if (journal.rollbackKind === 'portable' && portable === undefined && journal.unprotected !== true) {
        await this.loadPortableRollback(journal, passphrase);
      }
      await this.finishJournal();
      return this.rollbackOutcome(journal);
    }
    if (journal.rollbackKind === 'physical') {
      if (journal.rollbackDispatched === true && options?.confirmDiscardChanges !== true) {
        return this.reconcileDispatchedPhysicalRollback(journal);
      }
      let expectedLiveProof: LocalRecoveryLiveDatabaseProof | undefined;
      if (options?.confirmDiscardChanges === true) {
        if (options.expectedLiveProof !== undefined) {
          if (!this.validLiveDatabaseProof(options.expectedLiveProof)) return { state: 'interrupted' };
          expectedLiveProof = options.expectedLiveProof;
        } else {
          expectedLiveProof = await this.observeLiveDatabaseProof();
        }
      } else {
        const initial = await this.resolveInitialPhysicalRollbackProof(journal);
        if (initial.kind === 'interrupted') return { state: 'interrupted' };
        if (initial.kind === 'needsConfirmation') {
          return {
            state: 'interrupted',
            rollbackDecision: 'liveProofStale',
            rollbackReobservedProof: initial.reobservedProof,
          };
        }
        expectedLiveProof = initial.expectedLiveProof;
      }
      if (!this.validLiveDatabaseProof(expectedLiveProof)) {
        return { state: 'interrupted' };
      }
      const operationId = this.allocatePhysicalRollbackOperationId(journal, options?.confirmDiscardChanges === true);
      if (!this.validRollbackOperationId(operationId)) {
        return { state: 'interrupted' };
      }
      const priorRollbackRequested = journal.rollbackRequested;
      journal.rollbackRequested = true;
      journal.rollbackOperationId = operationId;
      journal.rollbackDispatchLiveDb = expectedLiveProof;
      journal.rollbackDispatched = true;
      await this.saveJournal(journal);
      let receipt: JsonObject;
      try {
        receipt = await this.request('runtime.storage.backup.restore', {
          operationId,
          backupId: journal.rollbackId,
          expectedSha256: journal.rollbackSha256,
          expectedLiveProof: expectedLiveProof as unknown as JsonObject,
        });
      } catch (error) {
        if (isPhysicalRestoreLiveProofStaleError(error)) {
          // Keep rollbackOperationId reusable because Core rejected before writing a receipt.
          journal.rollbackRequested = priorRollbackRequested;
          journal.rollbackDispatched = undefined;
          journal.rollbackDispatchLiveDb = undefined;
          await this.saveJournal(journal);
          return this.reobserveLiveProofOutcome();
        }
        throw error;
      }
      if (receipt['operationId'] !== operationId || receipt['restored'] !== true ||
        !this.validPhysicalBackupReceipt(receipt, journal)) {
        return { state: 'interrupted' };
      }
      journal.rollbackCompleted = true;
      journal.rollbackStatus = 'current';
      await this.saveJournal(journal);
    } else {
      const archive = portable ?? await this.loadPortableRollback(journal, passphrase);
      const identity: Preview = { packageSha256: journal.rollbackSha256, bundleSha256: journal.rollbackSha256 };
      const parent = 'rollback-v1-' + journal.operationId.slice('quarantined-v1-'.length);
      const applied = await this.applyMetadata(parent, archive, passphrase, false, admit);
      if (!applied.committed) return { state: 'interrupted' };
      const authorize = applied.dispatched ? undefined : admit;
      let superseded = !applied.currentOwner;
      if (!superseded) {
        for (let index = 0; index < archive.rows.length; index++) {
          const row = archive.rows[index], original = row.original;
          if (original === null || !this.canMaterialize(original)) continue;
          const retained = await this.retained(original, ALWAYS_CURRENT);
          if (retained === undefined) continue;
          const path = this.originalPath(work, index, original);
          await this.copyArchive(retained, path, ALWAYS_CURRENT, original.sha256, original.byteLength);
          let result: ResourceRestoreOutcome;
          try { result = await this.restoreOriginal(path, row.bookId, original, parent, identity, authorize); }
          finally { await this.unlink(path).catch((): void => {}); }
          if (result.kind === 'retiredOwner') {
            superseded = true;
            break;
          }
        }
      }
      await authorize?.();
      journal.rollbackCompleted = true;
      journal.rollbackStatus = superseded ? 'historical' : 'current';
      await this.saveJournal(journal);
    }
    await this.finishJournal();
    return this.rollbackOutcome(journal);
  }

  private async apply(work: string, archive: Archive, journal: Journal, passphrase: string,
    admit?: Admission, current?: () => boolean): Promise<LocalRecoveryOutcome> {
    const applied = await this.applyMetadata(journal.operationId, archive, passphrase, true, admit, current);
    if (!applied.committed) return { state: 'interrupted' };
    // UI admission ends at dispatch. A system migration remains bound to its Ability through cleanup.
    const authorize = applied.dispatched ? undefined : admit;
    await authorize?.();
    if (!applied.currentOwner) {
      await this.finishJournal(current);
      return { state: 'restoredHistorical' };
    }
    if (!applied.dispatched) {
      this.checkCurrent(current);
      await this.runtime?.reconcileLibraryActivationFence?.(true);
    }
    if (journal.rollbackKind === 'physical') {
      if (applied.dispatched) {
        this.checkCurrent(current);
        journal.postApplyLiveDb = await this.observeLiveDatabaseProof();
        this.checkCurrent(current);
        await this.saveJournal(journal);
      } else if (journal.postApplyLiveDb === undefined && journal.liveProofContinuityBroken !== true) {
        // Metadata was already committed before this re-entry without a saved postApplyLiveDb snapshot;
        // do not snapshot a potentially drifted live DB into rollback scope.
        journal.liveProofContinuityBroken = true;
        this.checkCurrent(current);
        await this.saveJournal(journal);
      }
    }
    for (let index = 0; index < archive.rows.length; index++) {
      const row = archive.rows[index];
      if (row.included && row.original !== null) {
        const path = this.originalPath(work, index, row.original);
        const preChildLiveDb = journal.rollbackKind === 'physical' && journal.liveProofContinuityBroken !== true
          ? await this.observeLiveDatabaseProof()
          : undefined;
        const result = await this.restoreOriginal(path, row.bookId, row.original, journal.operationId, journal, authorize, current);
        if (result.kind === 'retiredOwner') {
          await authorize?.();
          await this.finishJournal(current);
          return { state: 'restoredHistorical' };
        }
        if (result.kind === 'restored' && journal.rollbackKind === 'physical') {
          this.checkCurrent(current);
          if (journal.liveProofContinuityBroken !== true) {
            const preMatches = this.sameLiveDatabaseProof(preChildLiveDb, journal.postApplyLiveDb);
            const postLive = preMatches && result.writeGeneration !== undefined
              ? await this.observeLiveDatabaseProof()
              : undefined;
            this.checkCurrent(current);
            if (preMatches && result.writeGeneration !== undefined &&
              this.validLiveDatabaseProof(postLive) &&
              postLive.writeGeneration === result.writeGeneration &&
              postLive.databaseIdentity === journal.postApplyLiveDb!.databaseIdentity) {
              journal.postApplyLiveDb = postLive;
            } else {
              // Continuity broken (prior drift or concurrent write around restoreOriginal);
              // permanently lock and never launder unrelated writes into postApplyLiveDb.
              journal.liveProofContinuityBroken = true;
            }
            await this.saveJournal(journal);
          }
        } else if (result.kind === 'alreadyFinalized' && journal.rollbackKind === 'physical') {
          this.checkCurrent(current);
          if (journal.liveProofContinuityBroken !== true) {
            const live = result.writeGeneration !== undefined
              ? await this.observeLiveDatabaseProof()
              : undefined;
            this.checkCurrent(current);
            if (result.writeGeneration !== undefined &&
              this.validLiveDatabaseProof(live) &&
              live.writeGeneration === result.writeGeneration &&
              (journal.postApplyLiveDb === undefined ||
                live.databaseIdentity === journal.postApplyLiveDb.databaseIdentity)) {
              journal.postApplyLiveDb = live;
            } else {
              journal.liveProofContinuityBroken = true;
            }
            await this.saveJournal(journal);
          }
        }
      }
    }
    await authorize?.();
    await this.finishJournal(current);
    return this.outcome('restored', archive.rows);
  }

  private async parentStatus(operationId: string, packageSha256: string, current?: () => boolean): Promise<unknown> {
    const receipt = await this.request('library.package.restore.status', { operationId, packageSha256 },
      PACKAGE_REQUEST_TIMEOUT_MS, current);
    if (receipt['operationId'] !== operationId || receipt['packageSha256'] !== packageSha256)
      throw new Error('Restore receipt identity changed');
    return receipt['status'];
  }

  private async isParentRetired(operationId: string, packageSha256: string, current?: () => boolean): Promise<boolean> {
    return await this.parentStatus(operationId, packageSha256, current) === 'committedHistorical';
  }

  private async applyMetadata(operationId: string, archive: Archive, passphrase: string, quarantine: boolean,
    admit?: Admission, current?: () => boolean): Promise<MetadataCommit> {
    let status = await this.parentStatus(operationId, archive.packageSha256, current);
    const dispatch = status === 'missing';
    if (dispatch) {
      await admit?.();
      const params: JsonObject = { operationId, packageSha256: archive.packageSha256, content: archive.content,
        password: resolveCoreRecoveryPassphrase(passphrase) };
      if (quarantine) params['quarantineRestoredRules'] = true;
      await this.request('library.package.restore.apply', params, PACKAGE_REQUEST_TIMEOUT_MS, current);
      status = await this.parentStatus(operationId, archive.packageSha256, current);
    }
    return {
      committed: status === 'committedCurrent' || status === 'committedHistorical',
      currentOwner: status === 'committedCurrent',
      dispatched: dispatch,
    };
  }

  private async finishJournal(current?: () => boolean): Promise<void> {
    this.checkCurrent(current);
    await this.unlink(this.journalPath());
    try { await this.clearUnaccepted(current); }
    catch (_) { hilog.warn(LOG_DOMAIN, 'Reader', 'Completed local recovery cleanup deferred'); }
  }

  private saveJournal(journal: Journal): Promise<void> {
    return replaceReaderAtomicSnapshot(this.journalPath(), this.directory, JSON.stringify(journal));
  }

  private async prepareJournal(packageSha256: string, bundleSha256: string, passphrase: string,
    operationId: string = `quarantined-v1-${util.generateRandomUUID(true)}`, current?: () => boolean): Promise<Journal> {
    const storage = this.object((await this.request('core.info', {}, undefined, current))['storageFormat']);
    const capabilities = this.object(storage['capabilities']);
    const physicalBackup = capabilities['physicalBackup'];
    const physicalRestore = capabilities['physicalRestore'];
    if (typeof physicalBackup !== 'boolean' || typeof physicalRestore !== 'boolean') {
      throw new Error('Core rollback capabilities are unavailable');
    }
    const physical = physicalBackup && physicalRestore;
    let rollbackId: string | undefined;
    let rollbackSha256: string;
    let rollbackLiveDb: LocalRecoveryLiveDatabaseProof | undefined;
    if (physical) {
      const reply = await this.request('runtime.storage.backup.create', {}, undefined, current);
      if (typeof reply['backupId'] !== 'string' || !LIBRARY_ID.test(reply['backupId']) ||
        typeof reply['sha256'] !== 'string' || !HASH.test(reply['sha256'])) throw new Error('Core physical rollback point is unconfirmed');
      const liveDb = reply['liveProof'];
      if (!this.validLiveDatabaseProof(liveDb)) throw new Error('Core physical rollback live database proof is unavailable');
      rollbackId = reply['backupId'];
      rollbackSha256 = reply['sha256'];
      rollbackLiveDb = liveDb;
    } else {
      const snapshot = await this.captureForExport(resolveCoreRecoveryPassphrase(passphrase), false, current);
      this.checkCurrent(current);
      rollbackSha256 = snapshot.packageSha256;
      await replaceReaderAtomicSnapshot(this.rollbackPath(), this.directory, snapshot.content);
      if (await recoveryHashFile(this.rollbackPath()) !== rollbackSha256) throw new Error('Core rollback snapshot is unconfirmed');
    }
    const journal: Journal = { schemaVersion: 1, operationId, packageSha256, bundleSha256,
      rollbackKind: physical ? 'physical' : 'portable', rollbackId, rollbackSha256, rollbackLiveDb };
    if (passphrase.length === 0) journal.unprotected = true;
    return journal;
  }

  private async checkOriginalsReadable(work: string, archive: Archive, current?: () => boolean): Promise<void> {
    for (let index = 0; index < archive.rows.length; index++) {
      const row = archive.rows[index];
      if (!row.included || row.original === null) continue;
      const input: JsonObject = { bookId: row.bookId, fileName: `book.${row.original.sourceFormat}`,
        filePath: this.originalPath(work, index, row.original) };
      const parsed = await this.request('import.parse', { kind: 'localBook', input }, undefined, current);
      const summary = this.object(this.object(parsed['preview'])['summary']);
      const readability = this.object(summary['integrity'])['readability'];
      if (readability !== 'complete' && readability !== 'recoverable') this.reject();
    }
  }

  private async restoreOriginal(path: string, bookId: string, original: Original, parent: string,
    identity: Preview, admit?: Admission, current?: () => boolean): Promise<ResourceRestoreOutcome> {
    const childOperationId = 'resource-' + await recoveryDigest(recoveryUtf8(
      JSON.stringify([parent, 'local', bookId, original.sha256])));
    const binding: JsonObject = { schemaVersion: 1, parentOperationId: parent,
      packageSha256: identity.packageSha256, bundleSha256: identity.bundleSha256, childOperationId, bookId,
      originalSha256: original.sha256, originalBytes: original.byteLength, sourceFormat: original.sourceFormat };
    let statusResult = await this.resourceStatus(binding, parent, identity.packageSha256, current);
    if (statusResult.owner === 'historical') return { kind: 'retiredOwner' };
    let receipt = statusResult.receipt;
    if (receipt['status'] === 'finalized') {
      const writeGeneration = typeof receipt['writeGeneration'] === 'string' &&
        receipt['writeGeneration'].length > 0 && WRITE_GENERATION.test(receipt['writeGeneration'])
        ? receipt['writeGeneration']
        : undefined;
      return { kind: 'alreadyFinalized', writeGeneration };
    }
    // Retain and verify original bytes before Core makes the book readable.
    const runtime = this.requireRuntime();
    this.checkCurrent(current);
    const materialized = await runtime.localBooks.prepareSystemLocalBookInput(fileUri.getUriFromPath(path));
    const hashBookId = `local:${original.sha256}`;
    if (materialized.state !== 'ready') throw new Error('Could not stage the original book');
    const input = materialized.input;
    let committed = false;
    let keepStageForRecovery = false;
    try {
      if (input.bookId !== hashBookId) throw new Error('Original staging identity changed');
      if (admit !== undefined) await admit();
      this.checkCurrent(current);
      keepStageForRecovery = true;
      const commit = await runtime.localBooks.commitLocalBookInput(input);
      committed = true;
      this.checkCurrent(current);
      if (!await this.verifiedOriginal(commit.path, original))
        throw new Error('Retained original does not match the recovery receipt');
      keepStageForRecovery = false;
      if (receipt['status'] === 'missing') {
        const expectation = this.object(receipt['originalExpectation']);
        const basis = expectation['basis'];
        if (typeof basis !== 'string' || basis.length === 0) throw new Error('Original restore basis is missing');
        binding['targetBasis'] = basis;
        const parsed = await this.request('import.parse', { kind: 'localBook', input: {
          bookId, fileName: input.fileName, filePath: commit.path, originalExpectation: expectation,
          resourceRestoreBinding: binding,
        } }, undefined, current);
        try {
          await this.request('library.resource.restore.persist', { binding, parsed }, PACKAGE_REQUEST_TIMEOUT_MS, current);
        } catch (error) {
          if (await this.isParentRetired(parent, identity.packageSha256, current)) return { kind: 'retiredOwner' };
          throw error;
        }
        statusResult = await this.resourceStatus(binding, parent, identity.packageSha256, current);
        if (statusResult.owner === 'historical') return { kind: 'retiredOwner' };
        receipt = statusResult.receipt;
      }
      if (receipt['status'] === 'persisted') {
        try {
          await this.request('import.finalize', { rollbackToken: this.object(receipt['rollbackToken']) }, undefined, current);
        } catch (error) {
          if (await this.isParentRetired(parent, identity.packageSha256, current)) return { kind: 'retiredOwner' };
          throw error;
        }
        statusResult = await this.resourceStatus(binding, parent, identity.packageSha256, current);
        if (statusResult.owner === 'historical') return { kind: 'retiredOwner' };
        receipt = statusResult.receipt;
      }
      if (receipt['status'] !== 'finalized') throw new Error('Original publication is unconfirmed');
      const writeGeneration = typeof receipt['writeGeneration'] === 'string' &&
        receipt['writeGeneration'].length > 0 && WRITE_GENERATION.test(receipt['writeGeneration'])
        ? receipt['writeGeneration']
        : undefined;
      return { kind: 'restored', writeGeneration };
    } finally {
      if (keepStageForRecovery) {
        if (!committed) {
          try { runtime.localBooks.releaseActiveLocalBookStage(input); }
          catch (_) { /* Preserve the recovery failure; startup scan retains unconfirmed stages. */ }
        }
      } else {
        await runtime.localBooks.discardLocalBookInput(input).catch(() => {});
      }
    }
  }

  private async resourceStatus(binding: JsonObject, parentOperationId: string,
    packageSha256: string, current?: () => boolean): Promise<ResourceStatusResult> {
    let receipt: JsonObject;
    try {
      receipt = await this.request('library.resource.restore.status', { binding }, PACKAGE_REQUEST_TIMEOUT_MS, current);
    } catch (error) {
      if (await this.isParentRetired(parentOperationId, packageSha256, current)) {
        return { owner: 'historical', finalized: false };
      }
      throw error;
    }
    const actual = this.object(receipt['binding']);
    if (Object.keys(binding).some((field: string): boolean => actual[field] !== binding[field])) {
      throw new Error('Original restore receipt identity changed');
    }
    const owner = receipt['parentStatus'];
    if (owner === 'historical') {
      return { owner: 'historical', finalized: receipt['status'] === 'finalized' };
    }
    if (owner !== 'current') {
      throw new Error('Original restore owner status is unavailable');
    }
    return { owner: 'current', receipt };
  }

  private openPending(work: string, passphrase: string, identity: Preview): Promise<Archive> {
    return this.open(this.packagePath(), work, passphrase, ALWAYS_CURRENT, identity);
  }

  private async open(path: string, work: string, passphrase: string, current: () => boolean,
    identity?: BundleIdentity): Promise<Archive> {
    if (identity !== undefined && await recoveryHashFile(path) !== identity.bundleSha256) this.reject();
    await recoveryReserve(this.directory, 2 * await this.archiveSize(path) + (identity === undefined ? 0 : MAX_ORIGINAL_BYTES));
    const plaintext = `${work}/quarantine`;
    let completed = false;
    try {
      if (passphrase === '') await openPlainRecoveryFile(path, plaintext, current);
      else await openRecoveryFile(path, plaintext, passphrase, current);
      const archive = await recoveryWithFile(plaintext, fileIo.OpenMode.READ_ONLY, async (file): Promise<Archive> => {
        const length = new DataView((await recoveryRead(file.fd, 4)).buffer).getUint32(0);
        if (length === 0 || length > MAX_HEADER_BYTES) this.reject();
        let decoded: JsonObject;
        try { decoded = this.object(JSON.parse(recoveryText(await recoveryRead(file.fd, length)))); }
        catch (_) { return this.reject(); }
        const content = decoded['content'], packageSha256 = decoded['packageSha256'];
        if (typeof content !== 'string' || typeof packageSha256 !== 'string') this.reject();
        if (identity?.packageSha256 !== undefined && packageSha256 !== identity.packageSha256) this.reject();
        const rows = this.decodeRows(decoded['rows'], false);
        const inspection = await this.inspectCore(content, packageSha256, resolveCoreRecoveryPassphrase(passphrase), false, current);
        const expected = inspection.rows;
        if (expected.length !== rows.length) this.reject();
        for (let index = 0; index < rows.length; index++) {
          this.checkCurrent(current);
          const row = rows[index], exact = expected[index];
          if (row.bookId !== exact.bookId || JSON.stringify(row.original) !== JSON.stringify(exact.original)) this.reject();
          if (!row.included || row.original === null) continue;
          const original = row.original;
          await recoveryOutput(this.originalPath(work, index, original), async (emit): Promise<void> => {
            if (await recoveryCopyBytes(file.fd, original.byteLength, emit, current) !== original.sha256) this.reject();
          });
        }
        if ((await fileIo.read(file.fd, new ArrayBuffer(1))) !== 0) this.reject();
        inspection.rows = rows;
        return inspection;
      });
      completed = true;
      return archive;
    } finally {
      try { await this.unlink(plaintext); }
      catch (error) { if (completed) throw error; }
    }
  }

  private async inspectCore(content: string, packageSha256: string, passphrase: string,
    includeLibraryId: boolean = false, current?: () => boolean): Promise<Archive> {
    if (!HASH.test(packageSha256)) this.reject();
    const params: JsonObject = { content, password: passphrase, includeLocalOriginals: true };
    if (includeLibraryId) params['includeSourceLibraryId'] = true;
    const preview = await this.request('library.package.inspect', params, PACKAGE_REQUEST_TIMEOUT_MS, current).catch((): never => {
      this.checkCurrent(current);
      return this.reject();
    });
    if (preview['packageSha256'] !== packageSha256 || preview['scope'] !== 'coreLibraryMetadata') this.reject();
    const libraryId = includeLibraryId ? preview['sourceLibraryId'] : undefined;
    const createdAt = includeLibraryId ? preview['createdAtUnixMillis'] : undefined;
    if (libraryId !== undefined && (typeof libraryId !== 'string' || !LIBRARY_ID.test(libraryId))) this.reject();
    if (createdAt !== undefined && (typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt <= 0)) this.reject();
    return { content, packageSha256, rows: this.decodeRows(preview['localOriginals'], true),
      libraryId: libraryId as string | undefined, createdAt: createdAt as number | undefined };
  }

  private async captureForExport(passphrase: string, includeLibraryId: boolean = false, current?: () => boolean): Promise<Archive> {
    if (this.exportPort !== undefined) {
      const captured = await this.exportPort.capture(passphrase);
      if (!HASH.test(captured.packageSha256) || typeof captured.content !== 'string') this.reject();
      return { content: captured.content, packageSha256: captured.packageSha256,
        businessSha256: typeof captured.businessSha256 === 'string' && HASH.test(captured.businessSha256) ? captured.businessSha256 : undefined,
        rows: this.decodeRows(captured.localOriginals, true) };
    }
    const exported = await this.request('library.package.export', { password: passphrase }, PACKAGE_REQUEST_TIMEOUT_MS, current);
    const content = exported['content'], packageSha256 = exported['packageSha256'];
    const businessSha256 = exported['businessSha256'];
    if (typeof content !== 'string' || typeof packageSha256 !== 'string') return this.reject();
    const inspected = await this.inspectCore(content, packageSha256, passphrase, includeLibraryId, current);
    if (typeof businessSha256 === 'string' && HASH.test(businessSha256)) {
      inspected.businessSha256 = businessSha256;
    }
    return inspected;
  }

  private decodeRows(raw: unknown, fromCore: boolean): Row[] {
    if (!Array.isArray(raw) || raw.length > MAX_ORIGINALS) return this.reject();
    const rows: Row[] = [];
    const seen = new Set<string>();
    for (const value of raw) {
      const data = this.object(value);
      const bookId = data['bookId'];
      if (typeof bookId !== 'string' || bookId.length === 0 || bookId.length > 4096 || seen.has(bookId)) this.reject();
      seen.add(bookId);
      const included = !fromCore && data['included'] === true;
      if (!fromCore && typeof data['included'] !== 'boolean') this.reject();
      let original: Original | null = null;
      if (data['original'] !== null) {
        const descriptor = this.object(data['original']);
        const sha256 = descriptor['sha256'], byteLength = descriptor['byteLength'], sourceFormat = descriptor['sourceFormat'];
        if (typeof sha256 !== 'string' || !HASH.test(sha256) || typeof byteLength !== 'number' ||
          !Number.isSafeInteger(byteLength) || byteLength <= 0 || typeof sourceFormat !== 'string' ||
          !/^[a-z0-9-]{1,16}$/.test(sourceFormat)) this.reject();
        original = { sha256, byteLength, sourceFormat };
      }
      if (included && (original === null || !this.canMaterialize(original))) this.reject();
      rows.push({ bookId, original, included });
    }
    return rows;
  }

  private canMaterialize(original: Original): boolean {
    return original.byteLength <= MAX_ORIGINAL_BYTES && isReaderLocalBookFileName(`book.${original.sourceFormat}`);
  }

  private originalPath(work: string, index: number, original: Original): string {
    return `${work}/book-${index}.${original.sourceFormat}`;
  }

  private perform<T extends RecoverResult>(passphrase: string, action: (work: string) => Promise<T>,
    allowEmptyPassphrase: boolean = false): Promise<T | LocalRecoveryOutcome> {
    const run = (): Promise<T | LocalRecoveryOutcome> => this.performOwned(passphrase, action, allowEmptyPassphrase);
    return this.runtime === undefined ? run() : readerForegroundWork(this.runtime).trackLocal(run);
  }

  private async performOwned<T extends RecoverResult>(passphrase: string, action: (work: string) => Promise<T>,
    allowEmptyPassphrase: boolean = false): Promise<T | LocalRecoveryOutcome> {
    const bytes = recoveryUtf8(passphrase).length;
    if ((!allowEmptyPassphrase && bytes === 0) || bytes > 1024) return { state: 'rejected' };
    const directory = this.directory;
    const state = LocalRecoveryGateway.directoryState(directory);
    if (state.busy) return { state: 'failed' };
    state.busy = true;
    let work: string | undefined;
    try {
      const pendingCleanup = state.cleanup;
      if (pendingCleanup !== undefined) {
        await pendingCleanup.catch((): void => {
          hilog.warn(LOG_DOMAIN, 'Reader', 'LocalRecoveryGateway prior cleanup failed before starting recovery work');
        });
      }
      if (!(await fileIo.access(directory))) await fileIo.mkdir(directory, true);
      // Any prior process died before removing these private staging bytes.
      for (const entry of await fileIo.listFile(this.directory)) {
        if (/^work-[a-zA-Z0-9]+$/.test(entry)) await this.removeWorkIfPresent(`${this.directory}/${entry}`);
      }
      work = await fileIo.mkdtemp(`${this.directory}/work-XXXXXX`);
      return await action(work);
    } catch (error) {
      const recoveryReason = error instanceof LocalRecoveryFileError
        ? error.reason
        : readLocalRecoveryFileErrorReason(error);
      if (recoveryReason !== undefined) return { state: recoveryReason };
      if (error instanceof LocalRecoveryJournalCorruptError) return { state: 'interrupted' };
      const errObj = typeof error === 'object' && error !== null ? error as { name?: unknown; code?: unknown } : undefined;
      const errName = typeof errObj?.name === 'string' && errObj.name.length > 0 ? errObj.name : 'Error';
      const errCode = typeof errObj?.code === 'number' && Number.isFinite(errObj.code) ? errObj.code : -1;
      hilog.warn(LOG_DOMAIN, 'Reader', 'LocalRecoveryGateway unexpected failure: name=%{private}s code=%{public}d',
        errName, errCode);
      return { state: await this.pending().catch(() => true) ? 'interrupted' : 'failed' };
    } finally {
      if (work !== undefined) await this.removeWorkIfPresent(work).catch(() => {});
      state.busy = false;
      LocalRecoveryGateway.releaseIfIdle(directory, state);
    }
  }

  private async removeWorkIfPresent(path: string): Promise<void> {
    try { await fileIo.rmdir(path); }
    catch (error) { if (!this.isMissingFile(error)) throw error; }
  }

  private isMissingFile(error: unknown): boolean {
    const code = (error as { code?: number | string } | undefined)?.code;
    return code === 13900002 || code === 'ENOENT';
  }

  private async hasQuarantinedJournal(): Promise<boolean> {
    try {
      for (const entry of await fileIo.listFile(this.directory)) {
        if (entry.startsWith('restore.json.corrupt-')) return true;
      }
      return false;
    } catch (error) {
      if (this.isMissingFile(error)) return false;
      throw error;
    }
  }

  private async readJournal(): Promise<Journal | undefined> {
    if (!await this.pending()) {
      if (await this.hasQuarantinedJournal()) throw new LocalRecoveryJournalCorruptError();
      return undefined;
    }
    const path = this.journalPath();
    if ((await fileIo.stat(path)).size <= 4096) {
      const raw = await fileIo.readText(path);
      try {
        const journal = JSON.parse(raw) as Journal;
        if (this.validJournal(journal)) return journal;
      } catch (_) { /* Invalid bytes get quarantined below. */ }
    }
    hilog.warn(LOG_DOMAIN, 'Reader', 'Quarantining invalid local recovery journal');
    await quarantineCorruptSnapshotFile(path, this.directory);
    throw new LocalRecoveryJournalCorruptError();
  }

  private validJournal(journal: Journal): boolean {
    return journal?.schemaVersion === 1 && typeof journal.operationId === 'string' &&
      /^quarantined-v1-[a-f0-9-]{36}$/.test(journal.operationId) &&
      typeof journal.packageSha256 === 'string' && HASH.test(journal.packageSha256) &&
      typeof journal.bundleSha256 === 'string' && HASH.test(journal.bundleSha256) &&
      typeof journal.rollbackSha256 === 'string' && HASH.test(journal.rollbackSha256) &&
      (journal.origin === undefined || journal.origin === 'system' &&
        journal.operationId === systemRecoveryOperationId(journal.bundleSha256)) &&
      (journal.rollbackRequested === undefined || journal.rollbackRequested === true) &&
      (journal.rollbackDispatched === undefined || journal.rollbackDispatched === true) &&
      (journal.rollbackOperationId === undefined || this.validRollbackOperationId(journal.rollbackOperationId)) &&
      (journal.rollbackDispatchLiveDb === undefined || this.validLiveDatabaseProof(journal.rollbackDispatchLiveDb)) &&
      (journal.rollbackCompleted === undefined || journal.rollbackCompleted === true) &&
      (journal.rollbackStatus === undefined || (journal.rollbackCompleted === true &&
        (journal.rollbackStatus === 'current' || journal.rollbackStatus === 'historical'))) &&
      (journal.unprotected === undefined || journal.unprotected === true) &&
      (journal.rollbackLiveDb === undefined || this.validLiveDatabaseProof(journal.rollbackLiveDb)) &&
      (journal.postApplyLiveDb === undefined || this.validLiveDatabaseProof(journal.postApplyLiveDb)) &&
      (journal.liveProofContinuityBroken === undefined || journal.liveProofContinuityBroken === true) &&
      (journal.rollbackKind === 'portable' || journal.rollbackKind === 'physical' &&
        typeof journal.rollbackId === 'string' && LIBRARY_ID.test(journal.rollbackId));
  }

  private async observeLiveDatabaseProof(): Promise<LocalRecoveryLiveDatabaseProof | undefined> {
    if (this.liveDatabaseObserver !== undefined) return this.liveDatabaseObserver();
    const observer = this.requireRuntime().observeLiveDatabaseProof;
    if (typeof observer !== 'function') return undefined;
    return this.requireRuntime().observeLiveDatabaseProof();
  }

  private sameLiveDatabaseProof(
    a: LocalRecoveryLiveDatabaseProof | undefined,
    b: LocalRecoveryLiveDatabaseProof | undefined,
  ): boolean {
    if (!this.validLiveDatabaseProof(a) || !this.validLiveDatabaseProof(b)) return false;
    return a.databaseIdentity === b.databaseIdentity &&
      a.libraryId === b.libraryId &&
      a.writerInstanceId === b.writerInstanceId &&
      a.writeGeneration === b.writeGeneration;
  }

  private validLiveDatabaseProof(proof: unknown): proof is LocalRecoveryLiveDatabaseProof {
    if (typeof proof !== 'object' || proof === null || Array.isArray(proof)) return false;
    const candidate = proof as LocalRecoveryLiveDatabaseProof;
    return candidate.schemaVersion === 1 &&
      typeof candidate.databaseIdentity === 'string' && HASH.test(candidate.databaseIdentity) &&
      typeof candidate.libraryId === 'string' && LIBRARY_ID.test(candidate.libraryId) &&
      typeof candidate.writerInstanceId === 'string' && HASH.test(candidate.writerInstanceId) &&
      typeof candidate.writeGeneration === 'string' && WRITE_GENERATION.test(candidate.writeGeneration);
  }

  private validRollbackOperationId(operationId: unknown): operationId is string {
    if (typeof operationId !== 'string' || operationId.trim().length === 0 || CONTROL_CHARACTER.test(operationId)) {
      return false;
    }
    const bytes = recoveryUtf8(operationId).length;
    return bytes >= 1 && bytes <= MAX_ROLLBACK_OPERATION_ID_BYTES;
  }

  private fallbackPhysicalRollbackOperationId(journalOperationId: string): string {
    return 'rollback-v1-' + journalOperationId.slice('quarantined-v1-'.length);
  }

  private allocatePhysicalRollbackOperationId(journal: Journal, isRetryAfterConfirmation: boolean): string {
    const previous = journal.rollbackOperationId;
    if (isRetryAfterConfirmation && journal.rollbackDispatched === true) {
      const prior = previous ?? this.fallbackPhysicalRollbackOperationId(journal.operationId);
      const candidate = `rollback-v1-${util.generateRandomUUID(true)}`;
      if (candidate !== prior && this.validRollbackOperationId(candidate)) {
        return candidate;
      }
      return `rollback-v1-${util.generateRandomUUID(true)}`;
    }
    if (previous === undefined) {
      return this.fallbackPhysicalRollbackOperationId(journal.operationId);
    }
    return previous;
  }

  private async resolveInitialPhysicalRollbackProof(journal: Journal): Promise<
    | { kind: 'ready'; expectedLiveProof: LocalRecoveryLiveDatabaseProof }
    | { kind: 'needsConfirmation'; reobservedProof: LocalRecoveryLiveDatabaseProof }
    | { kind: 'interrupted' }
  > {
    if (journal.liveProofContinuityBroken === true) {
      const currentProof = await this.observeLiveDatabaseProof();
      if (!this.validLiveDatabaseProof(currentProof)) return { kind: 'interrupted' };
      return { kind: 'needsConfirmation', reobservedProof: currentProof };
    }
    const status = await this.parentStatus(journal.operationId, journal.packageSha256);
    if (status === 'committedCurrent' && this.validLiveDatabaseProof(journal.postApplyLiveDb)) {
      // Cross-library apply legitimately transitions libraryId while preserving databaseIdentity;
      // Core validates the full 4-tuple live proof atomically under its write lock (ADR-0007).
      if (this.validLiveDatabaseProof(journal.rollbackLiveDb) &&
        journal.postApplyLiveDb.databaseIdentity !== journal.rollbackLiveDb.databaseIdentity) {
        return { kind: 'interrupted' };
      }
      return { kind: 'ready', expectedLiveProof: journal.postApplyLiveDb };
    }
    if (status !== 'committedCurrent' && status !== 'missing' && status !== 'committedHistorical') {
      return { kind: 'interrupted' };
    }
    if (this.validLiveDatabaseProof(journal.rollbackLiveDb)) {
      return { kind: 'ready', expectedLiveProof: journal.rollbackLiveDb };
    }
    const currentProof = await this.observeLiveDatabaseProof();
    if (!this.validLiveDatabaseProof(currentProof)) return { kind: 'interrupted' };
    return { kind: 'needsConfirmation', reobservedProof: currentProof };
  }

  private async reconcileDispatchedPhysicalRollback(journal: Journal): Promise<LocalRecoveryOutcome> {
    const operationId = journal.rollbackOperationId ?? this.fallbackPhysicalRollbackOperationId(journal.operationId);
    if (!this.validRollbackOperationId(operationId)) {
      return { state: 'interrupted' };
    }
    let expectedLiveProof: LocalRecoveryLiveDatabaseProof | undefined;
    if (this.validLiveDatabaseProof(journal.rollbackDispatchLiveDb)) {
      expectedLiveProof = journal.rollbackDispatchLiveDb;
    } else {
      const parentStatus = await this.parentStatus(journal.operationId, journal.packageSha256);
      if (parentStatus === 'committedCurrent' && this.validLiveDatabaseProof(journal.postApplyLiveDb)) {
        expectedLiveProof = journal.postApplyLiveDb;
      } else if (parentStatus === 'missing' && this.validLiveDatabaseProof(journal.rollbackLiveDb)) {
        expectedLiveProof = journal.rollbackLiveDb;
      }
    }
    const params: JsonObject = { operationId };
    if (expectedLiveProof !== undefined) {
      params['expectedLiveProof'] = expectedLiveProof as unknown as JsonObject;
    }
    const reply = await this.request('runtime.storage.backup.restore.status', params);
    if (reply['operationId'] !== operationId) {
      throw new Error('Physical restore status identity changed');
    }
    const status = reply['status'];
    if (status === 'current' || status === 'historical') {
      if (!this.validPhysicalBackupReceipt(reply['receipt'], journal)) {
        return { state: 'interrupted' };
      }
      journal.rollbackCompleted = true;
      journal.rollbackStatus = status;
      await this.saveJournal(journal);
      await this.finishJournal();
      return this.rollbackOutcome(journal);
    }
    if (status === 'notCommitted' || status === 'unknown') {
      return { state: 'interrupted', rollbackDecision: status };
    }
    return { state: 'interrupted' };
  }

  private validPhysicalBackupReceipt(receipt: unknown, journal: Journal): boolean {
    if (typeof receipt !== 'object' || receipt === null || Array.isArray(receipt)) {
      return false;
    }
    const record = receipt as Record<string, unknown>;
    const format = record['format'];
    const schemaUserVersion = record['schemaUserVersion'];
    return record['backupId'] === journal.rollbackId &&
      record['sha256'] === journal.rollbackSha256 &&
      typeof format === 'string' &&
      typeof schemaUserVersion === 'number' &&
      SUPPORTED_PHYSICAL_BACKUP_FORMATS.get(format) === schemaUserVersion;
  }

  private rollbackOutcome(journal: Journal): LocalRecoveryOutcome {
    return journal.rollbackStatus === 'historical'
      ? { state: 'rolledBack', rollbackSuperseded: true }
      : { state: 'rolledBack' };
  }

  private async syncDirectory(): Promise<void> {
    await recoveryWithFile(this.directory, fileIo.OpenMode.READ_ONLY, (dir): Promise<void> => fileIo.fsync(dir.fd));
  }

  private async movePublished(from: string, to: string): Promise<void> {
    await fileIo.moveFile(from, to);
    await this.syncDirectory();
  }

  private async unlink(path: string): Promise<void> {
    try { await fileIo.unlink(path); }
    catch (error) { if (!this.isMissingFile(error)) throw error; }
  }

  private async clearUnaccepted(current?: () => boolean): Promise<void> {
    if (await this.pending() || await this.hasQuarantinedJournal()) return;
    // The journal's absence must survive a crash before removing its archive.
    await this.syncDirectory();
    this.checkCurrent(current);
    await this.unlink(this.candidatePath());
    this.checkCurrent(current);
    await this.unlink(this.packagePath());
    this.checkCurrent(current);
    await this.unlink(this.rollbackPath());
  }

  private async request(method: string, params: JsonObject, timeoutMs?: number, current?: () => boolean): Promise<JsonObject> {
    this.checkCurrent(current);
    const result = await this.requireRuntime().request(method, params, { timeoutMs, canContinue: current, canDispatch: current });
    this.checkCurrent(current);
    return result.data;
  }

  private requireRuntime(): ReaderRuntimeOwner {
    if (this.runtime === undefined) throw new Error('A read-only recovery owner cannot write application storage');
    return this.runtime;
  }

  private outcome(state: 'exported' | 'preview' | 'restored', rows: Row[]): LocalRecoveryOutcome {
    const included = rows.filter((row) => row.included).length;
    return { state, included, missing: rows.length - included };
  }

  private object(value: unknown): JsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) this.reject();
    return value as JsonObject;
  }

  private reject(): never { throw new LocalRecoveryFileError('rejected'); }

  private checkCurrent(current?: () => boolean): void {
    if (current !== undefined && !current()) throw new LocalRecoveryFileError('cancelled');
  }

  private candidatePath(): string { return `${this.directory}/candidate.readerbackup`; }
  private packagePath(): string { return `${this.directory}/pending.readerbackup`; }
  private journalPath(): string { return `${this.directory}/restore.json`; }
  private rollbackPath(): string { return `${this.directory}/rollback.metadata`; }
}
