import { hilog } from '@kit.PerformanceAnalysisKit';
import fileIo from '@ohos.file.fs';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import {
  compressToZip,
  decompressFromZip,
  recoveryHashFile,
  recoveryOutput,
  recoveryUtf8,
  recoveryWithFile,
  zipOriginalSize,
} from '../../../platform/backup/LocalRecoveryFile';
import {
  WEBDAV_META_ARCHIVE_MAX_BYTES,
  WebDavLibraryBackup,
  WebDavLibraryBackupError,
  type WebDavArchiveRow,
} from './WebDavLibraryBackup';
import {
  selectWebDavAutoBackupPruneTargets,
  shouldRunWebDavAutoBackup,
  WEBDAV_AUTO_BACKUP_RETENTION_LIMIT,
  type WebDavAutoBackupFrequency,
  type WebDavAutoBackupState,
} from './WebDavAutoBackupPolicy';
import {
  readWebDavAutoBackupState,
  readWebDavIncludeOriginals,
  recordWebDavAutoBackupAttempt,
  recordWebDavAutoBackupSuccess,
  setWebDavAutoBackupFrequency,
  setWebDavIncludeOriginals,
} from './WebDavAutoBackupPreferences';
import {
  type StoredWebDavConfig,
  type StoredWebDavState,
  WebDavCredentialStore,
} from './WebDavCredentialStore';
import {
  buildWebDavAuthorization,
  DEFAULT_WEBDAV_DIRECTORY,
  libraryProviderIdentity,
  readWebDavErrorCode,
  syncFailureMessage,
  SyncLibraryProviderChanged,
  validateStoredWebDavConfig,
  type SyncLibraryArchiveRow,
  type SyncLibraryBackupConfiguration,
  type SyncLibraryBackupResult,
  type SyncLibraryProvider,
  type SyncLibraryRecoveryAdapter,
  type SyncLibrarySweepStatus,
  type WebDavInspectLocalOriginalEntry,
  type WebDavMetaDocument,
} from './SyncWebDavCodec';

/**
 * Coordinates foreground and automatic WebDAV book-library backups, previews,
 * archive listing/removal, and inactive staging cleanup.
 */
export class SyncLibraryBackupCoordinator {
  private static readonly libraryOperations: WeakSet<ReaderRuntimeOwner> = new WeakSet<ReaderRuntimeOwner>();
  private static readonly librarySweeps: WeakSet<ReaderRuntimeOwner> = new WeakSet<ReaderRuntimeOwner>();
  private static readonly libraryStaging: WeakSet<ReaderRuntimeOwner> = new WeakSet<ReaderRuntimeOwner>();

  private readonly runtimeOwner: ReaderRuntimeOwner;
  private readonly credentials: WebDavCredentialStore;
  private libraryPreview: SyncLibraryProvider | undefined;

  static isOperationActive(owner: ReaderRuntimeOwner): boolean {
    return SyncLibraryBackupCoordinator.libraryOperations.has(owner);
  }

  constructor(runtimeOwner: ReaderRuntimeOwner, credentials: WebDavCredentialStore) {
    this.runtimeOwner = runtimeOwner;
    this.credentials = credentials;
  }

  async libraryBackupConfiguration(): Promise<SyncLibraryBackupConfiguration> {
    try {
      this.assertOwner();
      const pendingConfig = await this.credentials.reconcileConfigIntent((): boolean => this.isOwner());
      const saved = await this.credentials.loadSerializedState();
      const identity = libraryProviderIdentity(saved);
      const backupPasswordMissing = saved.config !== null && saved.config.backupPassword.length === 0;
      const configNeedsOriginal = pendingConfig !== undefined &&
        !await this.credentials.canContinueConfigIntent(pendingConfig.operationId);
      let autoBackupFrequency: WebDavAutoBackupFrequency = 'off';
      let includeOriginals = false;
      try {
        const ctx = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
        autoBackupFrequency = (await readWebDavAutoBackupState(ctx)).frequency;
        includeOriginals = await readWebDavIncludeOriginals(ctx);
      } catch (error) {
        hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup preferences read failed: %{private}s', syncFailureMessage(error));
      }
      this.assertOwner();
      return {
        url: saved.config?.url ?? '',
        user: saved.config?.user ?? '',
        directory: saved.config?.directory ?? DEFAULT_WEBDAV_DIRECTORY,
        allowInsecureTls: saved.config?.allowInsecureTls === true,
        autoBackupFrequency,
        includeOriginals,
        configured: identity !== undefined && !backupPasswordMissing,
        backupPasswordMissing,
        providerIdentity: identity,
        pendingPublication: false,
        publicationUnavailable: false,
        cleanupReceipt: undefined,
        pendingConfigId: pendingConfig?.operationId,
        configNeedsOriginal,
        removal: undefined,
        retirementUnavailable: false,
      };
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WebDAV library configuration load failed: %{public}s', syncFailureMessage(error));
      throw error;
    }
  }

  async setLibraryAutoBackupFrequency(frequency: WebDavAutoBackupFrequency): Promise<boolean> {
    this.assertOwner();
    try {
      const ctx = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
      await setWebDavAutoBackupFrequency(ctx, frequency);
      return true;
    } catch (_) {
      return false;
    }
  }

  async setLibraryIncludeOriginals(enabled: boolean): Promise<boolean> {
    this.assertOwner();
    try {
      const ctx = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
      await setWebDavIncludeOriginals(ctx, enabled);
      return true;
    } catch (_) {
      return false;
    }
  }

  async sweepLibraryPayloads(expectedIdentity: string, current: () => boolean): Promise<SyncLibrarySweepStatus> {
    if (!current() || !this.isOwner() || SyncLibraryBackupCoordinator.librarySweeps.has(this.runtimeOwner)) {
      return 'cancelled';
    }
    SyncLibraryBackupCoordinator.librarySweeps.add(this.runtimeOwner);
    try {
      const saved = await this.credentials.loadSerializedState();
      if (libraryProviderIdentity(saved) !== expectedIdentity) return 'cancelled';
      return await this.retireUnusedLibraryPayloads(saved, current);
    } catch (_) {
      return current() && this.isOwner() ? 'pending' : 'cancelled';
    } finally {
      SyncLibraryBackupCoordinator.librarySweeps.delete(this.runtimeOwner);
    }
  }

  async backupLibrary(
    recovery: SyncLibraryRecoveryAdapter,
    includeOriginals: boolean,
    current: () => boolean,
  ): Promise<SyncLibraryBackupResult> {
    return this.runLibraryOperation(current, async (provider: SyncLibraryProvider): Promise<SyncLibraryBackupResult> => {
      const rootDir = this.libraryDirectory(provider.identity);
      if (!(await fileIo.access(rootDir))) await fileIo.mkdir(rootDir, true);
      const workDir = `${rootDir}/work-backup-${Date.now()}`;
      await fileIo.mkdir(workDir, true);
      try {
        const captured = await recovery.captureForWebDav(provider.config.backupPassword, includeOriginals, current);
        if (!('kind' in captured)) {
          switch (captured.state) {
            case 'tooLarge': return { state: 'tooLarge' };
            case 'rejected': return { state: 'rejected' };
            case 'cancelled': return { state: 'cancelled' };
            case 'interrupted': return { state: 'interrupted' };
            default: return { state: 'failed' };
          }
        }
        await provider.assertCurrent();
        const includedBooks: string[] = [];
        if (includeOriginals) {
          for (const book of captured.books) {
            await provider.transport.publishBookArchive(
              book.sha256, book.sourceFormat, book.path, book.byteLength, provider.config.backupPassword, workDir);
            includedBooks.push(book.sha256);
          }
        }
        const createdAt = Date.now();
        const published = await this.publishCapturedMetadataPackage(
          provider, workDir, createdAt, captured.libraryId, captured.packageSha256,
          captured.content, includeOriginals, includedBooks);
        if (published.state === 'exported') {
          try {
            const ctx = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
            await recordWebDavAutoBackupSuccess(ctx, createdAt, captured.packageSha256);
          } catch (error) {
            hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup success record failed: %{private}s', syncFailureMessage(error));
          }
        }
        return published;
      } finally {
        await this.unlinkDirectoryRecursive(workDir);
      }
    }, 'staging');
  }

  async runAutoLibraryBackup(
    trigger: 'foreground' | 'background',
    recovery: SyncLibraryRecoveryAdapter,
    current: () => boolean,
  ): Promise<'skipped' | 'unchanged' | 'exported' | 'failed'> {
    if (!current() || !this.isOwner()) return 'skipped';
    let autoState: WebDavAutoBackupState;
    try {
      const ctx = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
      autoState = await readWebDavAutoBackupState(ctx);
      if (!shouldRunWebDavAutoBackup(trigger, autoState, Date.now())) return 'skipped';
      const saved = await this.credentials.loadSerializedState();
      if (libraryProviderIdentity(saved) === undefined || saved.config === null || saved.config.backupPassword.length === 0) return 'skipped';
      await recordWebDavAutoBackupAttempt(ctx, Date.now()).catch((): void => {});
    } catch (_) {
      return 'skipped';
    }
    let result: 'skipped' | 'unchanged' | 'exported' | 'failed' = 'failed';
    try {
      await this.runLibraryOperation(current, async (provider: SyncLibraryProvider): Promise<SyncLibraryBackupResult> => {
        const rootDir = this.libraryDirectory(provider.identity);
        if (!(await fileIo.access(rootDir))) await fileIo.mkdir(rootDir, true);
        const workDir = `${rootDir}/work-auto-${Date.now()}`;
        await fileIo.mkdir(workDir, true);
        try {
          const captured = await recovery.captureForWebDav(provider.config.backupPassword, false, current);
          if (!('kind' in captured)) {
            result = captured.state === 'cancelled' ? 'skipped' : 'failed';
            return { state: captured.state };
          }
          const ctx = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
          if (autoState.lastPackageSha256.length > 0 && captured.packageSha256 === autoState.lastPackageSha256) {
            await recordWebDavAutoBackupSuccess(ctx, Date.now(), captured.packageSha256).catch((): void => {});
            result = 'unchanged';
            return { state: 'cancelled' };
          }
          const createdAt = Date.now();
          const published = await this.publishCapturedMetadataPackage(
            provider, workDir, createdAt, captured.libraryId, captured.packageSha256, captured.content, false, []);
          if (published.state === 'exported') {
            await recordWebDavAutoBackupSuccess(ctx, createdAt, captured.packageSha256).catch((): void => {});
            try {
              const rows = await provider.transport.listArchives({});
              const pruneTargets = selectWebDavAutoBackupPruneTargets(
                rows.map((item: WebDavArchiveRow): string => item.fileName), WEBDAV_AUTO_BACKUP_RETENTION_LIMIT);
              for (const name of pruneTargets) {
                if (!current()) break;
                await provider.transport.deleteBackupArchive(name).catch((): void => {});
              }
            } catch (error) {
              hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup retention prune failed: %{private}s', syncFailureMessage(error));
            }
            result = 'exported';
          } else {
            result = published.state === 'cancelled' ? 'skipped' : 'failed';
          }
          return published;
        } finally {
          await this.unlinkDirectoryRecursive(workDir);
        }
      }, 'staging');
    } catch (_) {
      result = 'failed';
    }
    return result;
  }

  async previewLibraryBackup(
    recovery: SyncLibraryRecoveryAdapter,
    current: () => boolean,
    row?: SyncLibraryArchiveRow,
  ): Promise<SyncLibraryBackupResult> {
    this.cancelLibraryPreview(recovery);
    return this.runLibraryOperation(current, async (provider: SyncLibraryProvider): Promise<SyncLibraryBackupResult> => {
      if (row !== undefined && row.providerIdentity !== provider.identity) return { state: 'providerChanged' };
      const rootDir = this.libraryDirectory(provider.identity);
      if (!(await fileIo.access(rootDir))) await fileIo.mkdir(rootDir, true);
      const workDir = `${rootDir}/work-restore-${Date.now()}`;
      await fileIo.mkdir(workDir, true);
      try {
        const zipPath = `${workDir}/meta.zip`;
        const downloaded = await provider.transport.downloadLatest(zipPath, row?.fileName);
        if (downloaded === 'empty') return { state: 'empty' };
        const origSize = await zipOriginalSize(zipPath);
        if (!Number.isSafeInteger(origSize) || origSize <= 0 || origSize > 20 * 1024 * 1024) {
          return { state: 'rejected' };
        }
        const unzipDir = `${workDir}/unzip`;
        await fileIo.mkdir(unzipDir, true);
        await decompressFromZip(zipPath, unzipDir);
        const files = await fileIo.listFile(unzipDir);
        const jsonName = files.find((name: string): boolean => name.endsWith('.json'));
        if (jsonName === undefined) return { state: 'rejected' };
        const metaRaw = await fileIo.readText(`${unzipDir}/${jsonName}`);
        const meta = JSON.parse(metaRaw) as WebDavMetaDocument;
        if (meta.format !== 'reader.webdav.meta' || meta.version !== 3 ||
          typeof meta.content !== 'string' || typeof meta.packageSha256 !== 'string') {
          return { state: 'rejected' };
        }
        const inspect = await this.runtimeOwner.request('library.package.inspect', {
          content: meta.content,
          password: provider.config.backupPassword,
          includeLocalOriginals: true,
        });
        const rawOriginals = Array.isArray(inspect.data['localOriginals']) ?
          inspect.data['localOriginals'] as WebDavInspectLocalOriginalEntry[] : [];
        const availableOriginals = new Map<string, string>();
        for (const entry of rawOriginals) {
          const original = entry.original;
          if (original === null || original === undefined ||
            typeof original.sha256 !== 'string' || typeof original.byteLength !== 'number' ||
            typeof original.sourceFormat !== 'string' || availableOriginals.has(original.sha256)) {
            continue;
          }
          const bookDest = `${workDir}/book-${original.sha256.slice(0, 12)}.${original.sourceFormat}`;
          const ok = await provider.transport.downloadBookArchive(
            original.sha256, bookDest, original.byteLength, provider.config.backupPassword, workDir);
          if (ok) {
            availableOriginals.set(original.sha256, bookDest);
          }
        }
        const result = await recovery.stageWebDavBackup(
          provider.config.backupPassword, meta.content, meta.packageSha256, availableOriginals, current);
        if (result.state === 'preview') {
          await provider.assertCurrent();
          this.libraryPreview = provider;
        }
        return result;
      } finally {
        await this.unlinkDirectoryRecursive(workDir);
      }
    });
  }

  async listLibraryArchives(current: () => boolean): Promise<SyncLibraryBackupResult> {
    return this.runLibraryOperation(current, async (provider: SyncLibraryProvider): Promise<SyncLibraryBackupResult> => {
      const identity = await this.runtimeOwner.readLibraryBackupIdentity();
      const remote = await provider.transport.listArchives(identity ?? {});
      const archives = remote.map((row: WebDavArchiveRow): SyncLibraryArchiveRow => ({
        sha256: row.sha256,
        manifestSha256: row.manifestSha256,
        bytes: row.bytes,
        createdAt: row.createdAt,
        latest: row.latest,
        canDelete: row.canDelete,
        library: row.library,
        providerIdentity: provider.identity,
        fileName: row.fileName,
      }));
      return archives.length === 0 ? { state: 'empty', archives } : { state: 'listed', archives };
    });
  }

  async removeLibraryArchive(row: SyncLibraryArchiveRow, current: () => boolean): Promise<SyncLibraryBackupResult> {
    return this.runLibraryOperation(current, async (provider: SyncLibraryProvider): Promise<SyncLibraryBackupResult> => {
      if (row.providerIdentity !== provider.identity) return { state: 'providerChanged' };
      if (!row.canDelete) return { state: 'conflict' };
      await provider.transport.deleteBackupArchive(row.fileName);
      return { state: 'retirementCompleted' };
    });
  }

  cancelLibraryPreview(recovery: SyncLibraryRecoveryAdapter): void {
    this.libraryPreview = undefined;
    recovery.clearPreview();
  }

  async restoreLibraryBackup(recovery: SyncLibraryRecoveryAdapter, current: () => boolean): Promise<SyncLibraryBackupResult> {
    const preview = this.libraryPreview;
    if (preview === undefined) return { state: 'cancelled' };
    return this.runLibraryOperation(current, async (provider: SyncLibraryProvider): Promise<SyncLibraryBackupResult> => {
      if (provider.identity !== preview.identity || this.libraryPreview !== preview) {
        this.cancelLibraryPreview(recovery);
        return { state: 'providerChanged' };
      }
      await provider.assertCurrent();
      this.libraryPreview = undefined;
      let admissionError: Error | undefined;
      const outcome = await recovery.applyPackage(provider.config.backupPassword, async (): Promise<void> => {
        try { await provider.assertCurrent(); }
        catch (error) {
          admissionError = error instanceof Error ? error : new Error('Provider admission changed');
          throw admissionError;
        }
      });
      if (admissionError !== undefined) throw admissionError;
      return outcome;
    });
  }

  private async publishCapturedMetadataPackage(
    provider: SyncLibraryProvider,
    workDir: string,
    createdAt: number,
    libraryId: string | undefined,
    packageSha256: string,
    content: string,
    includeOriginals: boolean,
    includedBooks: string[],
  ): Promise<SyncLibraryBackupResult> {
    const identity = await this.runtimeOwner.readLibraryBackupIdentity();
    const metaDoc: WebDavMetaDocument = {
      format: 'reader.webdav.meta',
      version: 3,
      libraryId,
      writerInstanceId: identity?.writerInstanceId,
      createdAt,
      packageSha256,
      includeOriginals,
      includedBooks,
      content,
    };
    const metaJsonPath = `${workDir}/meta.json`;
    const metaZipPath = `${workDir}/meta.zip`;
    await recoveryOutput(metaJsonPath, async (emit): Promise<void> => {
      await emit(recoveryUtf8(JSON.stringify(metaDoc)));
    });
    await compressToZip(metaJsonPath, metaZipPath);
    const zipSize = (await fileIo.stat(metaZipPath)).size;
    if (zipSize <= 0) return { state: 'failed' };
    if (zipSize > WEBDAV_META_ARCHIVE_MAX_BYTES) return { state: 'tooLarge' };
    const zipSha256 = await recoveryHashFile(metaZipPath);
    await provider.transport.publishMetadataZip(metaZipPath, zipSha256, zipSize, {
      createdAt,
      libraryId: libraryId ?? identity?.libraryId,
      writerInstanceId: identity?.writerInstanceId,
    });
    return { state: 'exported' };
  }

  private async runLibraryOperation(
    current: () => boolean,
    action: (provider: SyncLibraryProvider) => Promise<SyncLibraryBackupResult>,
    operation: 'remote' | 'staging' = 'remote',
  ): Promise<SyncLibraryBackupResult> {
    const usesStaging = operation === 'staging';
    if (!current() || SyncLibraryBackupCoordinator.libraryOperations.has(this.runtimeOwner) ||
      (usesStaging && SyncLibraryBackupCoordinator.libraryStaging.has(this.runtimeOwner))) {
      return { state: 'cancelled' };
    }
    SyncLibraryBackupCoordinator.libraryOperations.add(this.runtimeOwner);
    if (usesStaging) SyncLibraryBackupCoordinator.libraryStaging.add(this.runtimeOwner);
    try {
      this.assertOwner();
      await this.credentials.requireConfigSettled();
      const saved = await this.credentials.loadSerializedState();
      const identity = libraryProviderIdentity(saved);
      if (identity === undefined) return { state: 'notConfigured' };
      const config: StoredWebDavConfig = validateStoredWebDavConfig(saved.config);
      const assertCurrent = async (): Promise<void> => {
        this.assertAdmission(current);
        await this.credentials.requireConfigSettled();
        const actual = await this.credentials.loadSerializedState();
        if (libraryProviderIdentity(actual) !== identity || actual.savePayloadHash !== saved.savePayloadHash) {
          throw new SyncLibraryProviderChanged();
        }
        this.assertAdmission(current);
      };
      const transport = new WebDavLibraryBackup(
        this.runtimeOwner,
        config,
        buildWebDavAuthorization(config),
        assertCurrent,
        (): boolean => !this.isOwner() || !current(),
      );
      return await action({ config, identity, assertCurrent, transport });
    } catch (error) {
      if (!current() || !this.isOwner()) return { state: 'cancelled' };
      if (error instanceof SyncLibraryProviderChanged) return { state: 'providerChanged' };
      if (error instanceof WebDavLibraryBackupError) {
        switch (error.reason) {
          case 'missing': return { state: 'missingDirectory' };
          case 'corrupt': return { state: 'rejected' };
          default: return { state: error.reason };
        }
      }
      return { state: 'failed' };
    } finally {
      if (usesStaging) SyncLibraryBackupCoordinator.libraryStaging.delete(this.runtimeOwner);
      SyncLibraryBackupCoordinator.libraryOperations.delete(this.runtimeOwner);
    }
  }

  private libraryDirectory(identity: string): string {
    return `${this.libraryRoot()}/${identity}`;
  }

  private libraryRoot(): string {
    return `${readerHostFilesDirectory(this.runtimeOwner.getUIAbilityContext().filesDir)}/reader-webdav-library`;
  }

  private async unlinkLibraryFile(path: string): Promise<void> {
    try { await fileIo.unlink(path); }
    catch (error) {
      const code = readWebDavErrorCode(error);
      if (code !== 13900002 && code !== 'ENOENT') throw error;
    }
  }

  /** An inaccessible journal must never be interpreted as absent. */
  private async libraryLocalStat(path: string): Promise<fileIo.Stat | undefined> {
    try { return await fileIo.lstat(path); }
    catch (error) {
      const code = readWebDavErrorCode(error);
      if (code === 13900002 || code === 'ENOENT') return undefined;
      throw error;
    }
  }

  private async retireUnusedLibraryPayloads(saved: StoredWebDavState, current: () => boolean): Promise<SyncLibrarySweepStatus> {
    const root = this.libraryRoot();
    const rootStat = await this.libraryLocalStat(root);
    if (rootStat === undefined) return 'done';
    if (!rootStat.isDirectory()) return 'pending';
    let pending = false;
    for (const identity of await fileIo.listFile(root)) {
      if (!current() || !this.isOwner() || SyncLibraryBackupCoordinator.libraryStaging.has(this.runtimeOwner)) {
        return 'cancelled';
      }
      if (identity === saved.saveOperationId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(identity)) {
        continue;
      }
      try {
        if (!await this.retireInactiveLibraryStaging(identity, saved, current)) return 'cancelled';
      } catch (_) { pending = true; }
    }
    return pending ? 'pending' : 'done';
  }

  private async retireInactiveLibraryStaging(
    identity: string,
    saved: StoredWebDavState,
    current: () => boolean,
  ): Promise<boolean> {
    if (!current() || !this.isOwner() || SyncLibraryBackupCoordinator.libraryStaging.has(this.runtimeOwner)) {
      return false;
    }
    SyncLibraryBackupCoordinator.libraryStaging.add(this.runtimeOwner);
    try {
      const directory = this.libraryDirectory(identity);
      if (!(await this.libraryLocalStat(directory))?.isDirectory()) return true;
      for (const name of await fileIo.listFile(directory)) {
        if (name !== 'verify.readerbackup' && name !== 'publish.json' && name !== 'retirement.json' &&
          !/^[a-f0-9]{64}\.readerbackup$/.test(name)) continue;
        const path = `${directory}/${name}`;
        if (!(await this.libraryLocalStat(path))?.isFile()) continue;
        if (!await this.librarySweepIsCurrent(saved, current)) return false;
        await this.unlinkLibraryFile(path);
      }
      await recoveryWithFile(directory, fileIo.OpenMode.READ_ONLY, (file): Promise<void> => fileIo.fsync(file.fd));
      return true;
    } finally {
      SyncLibraryBackupCoordinator.libraryStaging.delete(this.runtimeOwner);
    }
  }

  private async librarySweepIsCurrent(saved: StoredWebDavState, current: () => boolean): Promise<boolean> {
    await this.credentials.requireConfigSettled();
    const actual = await this.credentials.loadSerializedState();
    return current() && this.isOwner() && libraryProviderIdentity(actual) === saved.saveOperationId &&
      actual.savePayloadHash === saved.savePayloadHash;
  }

  private async unlinkDirectoryRecursive(dirPath: string): Promise<void> {
    try { await fileIo.rmdir(dirPath); } catch (_) { /* Temporary work directory cleanup; a leftover directory is harmless. */ }
  }

  private isOwner(): boolean {
    return ReaderRuntimeOwner.isCurrent(this.runtimeOwner);
  }

  private assertOwner(): void {
    if (!this.isOwner()) throw new Error('WebDAV runtime owner retired');
  }

  private assertAdmission(admitted?: () => boolean): void {
    this.assertOwner();
    if (admitted !== undefined && !admitted()) throw new Error('WebDAV route retired before dispatch');
  }
}
