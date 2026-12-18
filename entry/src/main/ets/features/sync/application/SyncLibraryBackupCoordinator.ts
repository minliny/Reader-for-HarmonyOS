import { hilog } from '@kit.PerformanceAnalysisKit';
import fileIo from '@ohos.file.fs';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { LocalRecoveryGateway as LocalRecoveryClient, WebDavMetadataCapture } from '../../bookshelf/application/LocalRecoveryGateway';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import {
  compressToZip,
  decompressFromZip,
  recoveryDigest,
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
  readWebDavAutoBackupPreferences,
  readWebDavAutoBackupState,
  readWebDavIncludeOriginals,
  recordWebDavAutoBackupAttempt,
  recordWebDavAutoBackupSuccess,
  setWebDavAutoBackupFrequency,
  setWebDavIncludeOriginals,
} from './WebDavAutoBackupPreferences';
import {
  WebDavJournalCorruptError,
  type StoredWebDavConfig,
  type StoredWebDavState,
  type WebDavConfigIntent,
  type WebDavConfiguration,
} from './WebDavConfiguration';
import { WebDavRecordFormatError } from './WebDavCredentialStore';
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
  type SyncLibrarySweepStatus,
  type WebDavInspectLocalOriginalEntry,
  type WebDavBookArchiveRef,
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
  private readonly credentials: WebDavConfiguration;
  private libraryPreview: SyncLibraryProvider | undefined;

  static isOperationActive(owner: ReaderRuntimeOwner): boolean {
    return SyncLibraryBackupCoordinator.libraryOperations.has(owner);
  }

  constructor(runtimeOwner: ReaderRuntimeOwner, credentials: WebDavConfiguration) {
    this.runtimeOwner = runtimeOwner;
    this.credentials = credentials;
  }

  async libraryBackupConfiguration(): Promise<SyncLibraryBackupConfiguration> {
    try {
      this.assertOwner();
      const pendingConfig = await this.reconcileLibraryConfigIntent();
      const saved = await this.loadLibraryConfigState();
      const identity = libraryProviderIdentity(saved);
      const backupPasswordMissing = saved.config !== null && saved.config.backupPassword.length === 0;
      let configNeedsOriginal = false;
      if (pendingConfig !== undefined) {
        try {
          configNeedsOriginal = !await this.credentials.canContinueConfigIntent(pendingConfig.operationId);
        } catch (error) {
          if (!(error instanceof SyntaxError || error instanceof WebDavRecordFormatError)) throw error;
          hilog.warn(0x5244, 'Reader', 'WebDAV config intent payload unreadable, treating as unavailable: %{private}s',
            syncFailureMessage(error));
          configNeedsOriginal = true;
        }
      }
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
        pendingConfigId: pendingConfig?.operationId,
        configNeedsOriginal,
      };
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WebDAV library configuration load failed: %{private}s', syncFailureMessage(error));
      throw error;
    }
  }

  private async reconcileLibraryConfigIntent(): Promise<WebDavConfigIntent | undefined> {
    try {
      return await this.credentials.reconcileConfigIntent((): boolean => this.isOwner());
    } catch (error) {
      if (!(error instanceof WebDavJournalCorruptError)) throw error;
      hilog.warn(0x5244, 'Reader', 'WebDAV config intent corrupt and quarantined, retrying reconcile once: %{private}s',
        syncFailureMessage(error));
    }
    return await this.credentials.reconcileConfigIntent((): boolean => this.isOwner());
  }

  private async loadLibraryConfigState(): Promise<StoredWebDavState> {
    try {
      return await this.credentials.loadSerializedState();
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof WebDavRecordFormatError)) throw error;
      hilog.warn(0x5244, 'Reader', 'WebDAV state unreadable, falling back to unconfigured: %{private}s',
        syncFailureMessage(error));
      return { config: null };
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

  backupLibrary(recovery: LocalRecoveryClient, includeOriginals: boolean,
    current: () => boolean): Promise<SyncLibraryBackupResult> {
    return this.runCapture(recovery, includeOriginals, current);
  }

  async runAutoLibraryBackup(trigger: 'foreground' | 'background', recovery: LocalRecoveryClient,
    current: () => boolean, retryAttemptAt?: number, recordAttempt?: (at: number) => void): Promise<'skipped' | 'unchanged' | 'exported' | 'failed'> {
    if (!current() || !this.isOwner() ||
      SyncLibraryBackupCoordinator.libraryOperations.has(this.runtimeOwner) ||
      SyncLibraryBackupCoordinator.libraryStaging.has(this.runtimeOwner)) {
      return 'skipped';
    }
    SyncLibraryBackupCoordinator.libraryOperations.add(this.runtimeOwner);
    SyncLibraryBackupCoordinator.libraryStaging.add(this.runtimeOwner);
    try {
      const context = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
      let auto: WebDavAutoBackupState;
      let includeOriginals = false;
      try {
        auto = await readWebDavAutoBackupState(context);
        if (!shouldRunWebDavAutoBackup(trigger, auto, Date.now(), retryAttemptAt)) return 'skipped';
        const saved = await this.credentials.loadSerializedState();
        if (libraryProviderIdentity(saved) === undefined || !saved.config?.backupPassword) return 'skipped';
        const latest = await readWebDavAutoBackupPreferences(context);
        auto = latest.state;
        includeOriginals = latest.includeOriginals;
        if (!shouldRunWebDavAutoBackup(trigger, auto, Date.now(), retryAttemptAt)) return 'skipped';
        if (!current() || !this.isOwner()) return 'skipped';
      } catch (_) {
        return 'skipped';
      }
      const attemptAt = Date.now();
      await recordWebDavAutoBackupAttempt(context, attemptAt, recordAttempt);
      const result = await this.runCaptureGuarded(recovery, includeOriginals, current, auto);
      if (result.state === 'exported' || result.state === 'unchanged') return result.state;
      return result.state === 'cancelled' ? 'skipped' : 'failed';
    } finally {
      SyncLibraryBackupCoordinator.libraryStaging.delete(this.runtimeOwner);
      SyncLibraryBackupCoordinator.libraryOperations.delete(this.runtimeOwner);
    }
  }

  private runCapture(recovery: LocalRecoveryClient, includeOriginals: boolean, current: () => boolean,
    auto?: WebDavAutoBackupState): Promise<SyncLibraryBackupResult> {
    return this.runLibraryOperation(current, (provider: SyncLibraryProvider): Promise<SyncLibraryBackupResult> =>
      this.executeCapture(provider, recovery, includeOriginals, current, auto), 'staging');
  }

  private runCaptureGuarded(recovery: LocalRecoveryClient, includeOriginals: boolean, current: () => boolean,
    auto: WebDavAutoBackupState): Promise<SyncLibraryBackupResult> {
    return this.runGuardedLibraryOperation(current, (provider: SyncLibraryProvider): Promise<SyncLibraryBackupResult> =>
      this.executeCapture(provider, recovery, includeOriginals, current, auto));
  }

  private async executeCapture(provider: SyncLibraryProvider, recovery: LocalRecoveryClient, includeOriginals: boolean,
    current: () => boolean, auto?: WebDavAutoBackupState): Promise<SyncLibraryBackupResult> {
    const context = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
    let effectiveIncludeOriginals = includeOriginals;
    if (auto !== undefined) {
      const latest = await readWebDavAutoBackupPreferences(context);
      if (latest.state.frequency === 'off' || !current() || !this.isOwner()) {
        return { state: 'cancelled' };
      }
      effectiveIncludeOriginals = latest.includeOriginals;
    } else {
      effectiveIncludeOriginals = await readWebDavIncludeOriginals(context);
      if (!current() || !this.isOwner()) return { state: 'cancelled' };
    }
    const root = this.libraryDirectory(provider.identity);
    if (!(await fileIo.access(root))) await fileIo.mkdir(root, true);
    const workDir = `${root}/work-${auto === undefined ? 'backup' : 'auto'}-${Date.now()}`;
    await fileIo.mkdir(workDir, true);
    try {
      const captured = await recovery.captureForWebDav(provider.config.backupPassword, effectiveIncludeOriginals, current);
      if (!('kind' in captured)) {
        const state = captured.state;
        if (auto !== undefined || state === 'tooLarge' || state === 'rejected' ||
          state === 'cancelled' || state === 'interrupted') return captured;
        return { state: 'failed' };
      }
      await provider.assertCurrent();
      if (auto !== undefined) {
        const afterCapture = await readWebDavAutoBackupPreferences(context);
        if (afterCapture.state.frequency === 'off' || afterCapture.includeOriginals !== effectiveIncludeOriginals ||
          !current() || !this.isOwner()) {
          return { state: 'cancelled' };
        }
      } else {
        const afterCapture = await readWebDavIncludeOriginals(context);
        if (afterCapture !== effectiveIncludeOriginals || !current() || !this.isOwner()) {
          return { state: 'cancelled' };
        }
      }
      const originalDigests = effectiveIncludeOriginals
        ? Array.from(new Set(captured.books.map((book): string => book.sha256))).sort()
        : [];
      const businessDigest = captured.businessSha256 === undefined ? undefined :
        await recoveryDigest(recoveryUtf8(JSON.stringify([captured.businessSha256, effectiveIncludeOriginals, originalDigests])));
      const matchesBusiness = businessDigest !== undefined && auto !== undefined &&
        auto.lastBusinessDigest === businessDigest &&
        auto.lastProviderIdentity === provider.identity &&
        auto.lastIncludeOriginals === effectiveIncludeOriginals;
      const matchesLegacyCipher = businessDigest === undefined && auto !== undefined &&
        auto.lastPackageSha256.length > 0 && auto.lastPackageSha256 === captured.packageSha256 &&
        (auto.lastProviderIdentity === undefined || auto.lastProviderIdentity === provider.identity) &&
        (auto.lastIncludeOriginals === undefined || auto.lastIncludeOriginals === effectiveIncludeOriginals);
      if (matchesBusiness || matchesLegacyCipher) {
        await this.recordSuccess(Date.now(), captured.packageSha256, provider.identity, businessDigest, effectiveIncludeOriginals);
        return { state: 'unchanged' };
      }
      const originalArchives: WebDavBookArchiveRef[] = [];
      if (effectiveIncludeOriginals) {
        const publishedBooks = new Set<string>();
        for (const book of captured.books) {
          if (publishedBooks.has(book.sha256)) continue;
          const encryptedSha256 = await provider.transport.publishBookArchive(
            book.sha256, book.sourceFormat, book.path, book.byteLength, provider.config.backupPassword, workDir);
          originalArchives.push({ bookSha256: book.sha256, encryptedSha256 });
          publishedBooks.add(book.sha256);
        }
      }
      const createdAt = Date.now();
      const published = await this.publishCapturedMetadataPackage(provider, workDir, createdAt, captured, effectiveIncludeOriginals, originalArchives);
      if (published.state === 'exported') {
        await this.recordSuccess(createdAt, captured.packageSha256, provider.identity, businessDigest, effectiveIncludeOriginals);
        if (auto !== undefined) await this.pruneArchives(provider.transport, current);
      }
      return published;
    } finally {
      await this.unlinkDirectoryRecursive(workDir);
    }
  }

  private async recordSuccess(createdAt: number, checksum: string, providerIdentity: string,
    businessDigest?: string, includeOriginals?: boolean): Promise<void> {
    try {
      const context = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
      await recordWebDavAutoBackupSuccess(context, createdAt, checksum, providerIdentity, businessDigest, includeOriginals);
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup success record failed: %{private}s', syncFailureMessage(error));
    }
  }

  private async pruneArchives(transport: WebDavLibraryBackup, current: () => boolean): Promise<void> {
    try {
      const rows = await transport.listArchives();
      const names = rows.map((row: WebDavArchiveRow): string => row.fileName);
      for (const name of selectWebDavAutoBackupPruneTargets(names, WEBDAV_AUTO_BACKUP_RETENTION_LIMIT)) {
        if (!current()) return;
        await transport.deleteBackupArchive(name).catch((): void => {});
      }
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup retention prune failed: %{private}s', syncFailureMessage(error));
    }
  }

  async previewLibraryBackup(
    recovery: LocalRecoveryClient,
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
        if (meta.format !== 'reader.webdav.meta' || (meta.version !== 3 && meta.version !== 4) ||
          typeof meta.content !== 'string' || typeof meta.packageSha256 !== 'string') {
          return { state: 'rejected' };
        }
        const versions = new Map<string, string>();
        if (meta.version === 4) {
          if (!Array.isArray(meta.originalArchives)) return { state: 'rejected' };
          for (const ref of meta.originalArchives) {
            if (!ref || !/^[a-f0-9]{64}$/.test(ref.bookSha256) || !/^[a-f0-9]{64}$/.test(ref.encryptedSha256) ||
              versions.has(ref.bookSha256)) return { state: 'rejected' };
            versions.set(ref.bookSha256, ref.encryptedSha256);
          }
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
          const version = versions.get(original.sha256);
          if (meta.version === 4 && version === undefined) continue;
          const bookDest = `${workDir}/book-${original.sha256}`;
          const ok = await provider.transport.downloadBookArchive(
            original.sha256, bookDest, original.byteLength, provider.config.backupPassword, workDir, version);
          if (ok) {
            availableOriginals.set(original.sha256, bookDest);
          }
        }
        if (meta.version === 4 && availableOriginals.size !== versions.size) return { state: 'rejected' };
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
      const remote = await provider.transport.listArchives();
      const archives = remote.map((row: WebDavArchiveRow): SyncLibraryArchiveRow =>
        ({ fileName: row.fileName, canDelete: row.canDelete, providerIdentity: provider.identity }));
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

  cancelLibraryPreview(recovery: LocalRecoveryClient): void {
    this.libraryPreview = undefined;
    recovery.clearPreview();
  }

  async restoreLibraryBackup(recovery: LocalRecoveryClient, current: () => boolean): Promise<SyncLibraryBackupResult> {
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
    captured: WebDavMetadataCapture,
    includeOriginals: boolean,
    originalArchives: WebDavBookArchiveRef[],
  ): Promise<SyncLibraryBackupResult> {
    const identity = await this.runtimeOwner.readLibraryBackupIdentity();
    const metaDoc: WebDavMetaDocument = {
      format: 'reader.webdav.meta',
      version: 4,
      libraryId: captured.libraryId,
      writerInstanceId: identity?.writerInstanceId,
      createdAt,
      packageSha256: captured.packageSha256,
      includeOriginals,
      originalArchives,
      content: captured.content,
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
      libraryId: captured.libraryId ?? identity?.libraryId,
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
      return await this.runGuardedLibraryOperation(current, action);
    } finally {
      if (usesStaging) SyncLibraryBackupCoordinator.libraryStaging.delete(this.runtimeOwner);
      SyncLibraryBackupCoordinator.libraryOperations.delete(this.runtimeOwner);
    }
  }

  private async runGuardedLibraryOperation(
    current: () => boolean,
    action: (provider: SyncLibraryProvider) => Promise<SyncLibraryBackupResult>,
  ): Promise<SyncLibraryBackupResult> {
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
      if (identity === saved.saveOperationId) {
        try {
          if (!await this.sweepLeftoverWorkDirectories(this.libraryDirectory(identity), saved, current)) return 'cancelled';
        } catch (_) { pending = true; }
        continue;
      }
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(identity)) {
        continue;
      }
      try {
        if (!await this.retireInactiveLibraryStaging(identity, saved, current)) return 'cancelled';
      } catch (_) { pending = true; }
    }
    return pending ? 'pending' : 'done';
  }

  private async sweepLeftoverWorkDirectories(
    directory: string,
    saved: StoredWebDavState,
    current: () => boolean,
  ): Promise<boolean> {
    if (!current() || !this.isOwner() ||
      SyncLibraryBackupCoordinator.libraryOperations.has(this.runtimeOwner) ||
      SyncLibraryBackupCoordinator.libraryStaging.has(this.runtimeOwner)) {
      return false;
    }
    if (!(await this.libraryLocalStat(directory))?.isDirectory()) return true;
    for (const name of await fileIo.listFile(directory)) {
      if (!/^work-(?:backup|auto|restore)-\d+$/.test(name)) continue;
      const path = `${directory}/${name}`;
      if (!(await this.libraryLocalStat(path))?.isDirectory()) continue;
      if (!await this.librarySweepIsCurrent(saved, current)) return false;
      await this.unlinkDirectoryRecursive(path);
    }
    return true;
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
        const path = `${directory}/${name}`;
        if (/^work-(?:backup|auto|restore)-\d+$/.test(name) && (await this.libraryLocalStat(path))?.isDirectory()) {
          if (!await this.librarySweepIsCurrent(saved, current)) return false;
          await this.unlinkDirectoryRecursive(path);
          continue;
        }
        if (name !== 'verify.readerbackup' && name !== 'publish.json' && name !== 'retirement.json' &&
          !/^[a-f0-9]{64}\.readerbackup$/.test(name)) continue;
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
    try {
      const stat = await this.libraryLocalStat(dirPath);
      if (stat === undefined) return;
      if (stat.isDirectory()) {
        for (const name of await fileIo.listFile(dirPath)) {
          await this.unlinkDirectoryRecursive(`${dirPath}/${name}`);
        }
        await fileIo.rmdir(dirPath);
      } else {
        await fileIo.unlink(dirPath);
      }
    } catch (_) { /* Temporary work directory cleanup; a leftover entry is reclaimed on next sweep. */ }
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
