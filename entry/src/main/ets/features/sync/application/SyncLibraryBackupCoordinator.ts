import { hilog } from '@kit.PerformanceAnalysisKit';
import fileIo from '@ohos.file.fs';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { LocalRecoveryGateway as LocalRecoveryClient, WebDavMetadataCapture } from '../../bookshelf/application/LocalRecoveryGateway';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import {
  compressToZip,
  decompressFromZip,
  LOCAL_RECOVERY_MAX_BYTES,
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
  type WebDavArchiveMetaProbe,
  type WebDavArchiveRow,
} from './WebDavLibraryBackup';
import {
  selectWebDavAutoBackupPruneTargets,
  shouldRunWebDavAutoBackup,
  WEBDAV_AUTO_BACKUP_RETENTION_LIMIT,
  type WebDavAutoBackupFrequency,
  type WebDavAutoBackupOwner,
  type WebDavAutoBackupRetentionEntry,
  type WebDavAutoBackupState,
} from './WebDavAutoBackupPolicy';
import {
  readWebDavAutoBackupPreferences,
  readWebDavAutoBackupState,
  readWebDavIncludeOriginals,
  recordWebDavAutoBackupAttempt,
  recordWebDavAutoBackupCleanupStatus,
  recordWebDavAutoBackupSuccess,
  setWebDavAutoBackupFrequency,
  setWebDavIncludeOriginals,
  type WebDavAutoBackupSuccessMetadata,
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
  computeSequentialRecoveryTotalBytes,
  computeWebDavBackupTotalBytes,
  DEFAULT_WEBDAV_DIRECTORY,
  isPackageRejectedError,
  libraryProviderIdentity,
  readWebDavErrorCode,
  syncFailureMessage,
  SyncLibraryProviderChanged,
  validateStoredWebDavConfig,
  WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES,
  type SyncLibraryArchiveRow,
  type SyncLibraryBackupConfiguration,
  type SyncLibraryBackupResult,
  type SyncLibraryProvider,
  type SyncLibrarySweepStatus,
  type WebDavBackupOriginalSizeEntry,
  type WebDavBookVerificationMode,
  type WebDavInspectLocalOriginalEntry,
  type WebDavBookArchiveRef,
  type WebDavMetaDocument,
} from './SyncWebDavCodec';

interface OriginalCoverageReport {
  expectedOriginals: number;
  included: number;
  missing: number;
  missingOriginals: string[];
}

interface RemoteRecoveryPointCheck {
  transport: WebDavLibraryBackup;
  auto: WebDavAutoBackupState;
  workDir: string;
  expectedLibraryId?: string;
  expectedWriterInstanceId?: string;
  capturedPackageSha256: string;
  effectiveIncludeOriginals: boolean;
  matchesBusiness: boolean;
}

interface MetadataPublicationRequest {
  provider: SyncLibraryProvider;
  workDir: string;
  createdAt: number;
  captured: WebDavMetadataCapture;
  includeOriginals: boolean;
  originalArchives: WebDavBookArchiveRef[];
  backupKind: 'auto' | 'manual';
  libraryId?: string;
  writerInstanceId?: string;
  originalVerification?: WebDavBookVerificationMode;
}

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
      let preferencesReadError = false;
      let cleanupFailedCount = 0;
      let lastMissingOriginalsCount = 0;
      let lastMissingOriginals: string[] = [];
      let lastOriginalVerification: WebDavBookVerificationMode | undefined;
      try {
        const ctx = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
        const prefs = await readWebDavAutoBackupPreferences(ctx);
        autoBackupFrequency = prefs.state.frequency;
        includeOriginals = prefs.includeOriginals;
        cleanupFailedCount = prefs.state.lastCleanupFailedCount ?? 0;
        lastMissingOriginalsCount = prefs.state.lastMissingOriginalsCount ?? 0;
        lastMissingOriginals = prefs.state.lastMissingOriginals ?? [];
        lastOriginalVerification = prefs.state.lastOriginalVerification;
      } catch (error) {
        preferencesReadError = true;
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
        preferencesReadError,
        cleanupFailedCount,
        lastMissingOriginalsCount,
        lastMissingOriginals,
        lastOriginalVerification,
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
      const identity = await this.runtimeOwner.readLibraryBackupIdentity();
      const expectedLibraryId = captured.libraryId ?? identity?.libraryId;
      const expectedWriterInstanceId = identity?.writerInstanceId;
      let coverage: OriginalCoverageReport | undefined;
      if (effectiveIncludeOriginals) {
        try {
          coverage = await this.measureOriginalCoverage(captured.content, provider.config.backupPassword, captured.books);
        } catch (error) {
          if (isPackageRejectedError(error)) return { state: 'passphraseError' };
          throw error;
        }
      }
      const totalBytes = computeWebDavBackupTotalBytes(
        recoveryUtf8(captured.content).length + WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES,
        effectiveIncludeOriginals ? captured.books : [],
      );
      if (totalBytes > LOCAL_RECOVERY_MAX_BYTES) {
        return { state: 'tooLarge', tooLargeScope: 'total' };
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
        const verifiedArchive = await this.verifyRemoteRecoveryPoint({
          transport: provider.transport,
          auto: auto as WebDavAutoBackupState,
          workDir,
          expectedLibraryId,
          expectedWriterInstanceId,
          capturedPackageSha256: captured.packageSha256,
          effectiveIncludeOriginals,
          matchesBusiness,
        });
        if (verifiedArchive !== undefined) {
          const retainedSha = matchesBusiness && (auto as WebDavAutoBackupState).lastPackageSha256.length > 0
            ? (auto as WebDavAutoBackupState).lastPackageSha256
            : captured.packageSha256;
          await this.recordSuccess(
            Date.now(), retainedSha, provider.identity, businessDigest, effectiveIncludeOriginals,
            {
              remoteArchiveName: verifiedArchive,
              missingOriginalsCount: coverage?.missing ?? 0,
              missingOriginals: coverage?.missingOriginals ?? [],
              originalVerification: (auto as WebDavAutoBackupState).lastOriginalVerification,
            },
          );
          return {
            state: 'unchanged',
            fileName: verifiedArchive,
            included: coverage?.included,
            missing: coverage?.missing,
            expectedOriginals: coverage?.expectedOriginals,
            missingOriginals: coverage?.missingOriginals,
          };
        }
      }
      const originalArchives: WebDavBookArchiveRef[] = [];
      let reusedOriginals = 0;
      let originalVerification: WebDavBookVerificationMode | undefined;
      if (effectiveIncludeOriginals) {
        const publishedBooks = new Set<string>();
        for (const book of captured.books) {
          if (publishedBooks.has(book.sha256)) continue;
          let bookReused = 0;
          const encryptedSha256 = await provider.transport.publishBookArchive(
            book.sha256, book.sourceFormat, book.path, book.byteLength,
            provider.config.backupPassword, workDir,
            (mode: WebDavBookVerificationMode): void => {
              bookReused = mode === 'metadataReused' ? 1 : 0;
            },
          );
          reusedOriginals += bookReused;
          originalArchives.push({ bookSha256: book.sha256, encryptedSha256 });
          publishedBooks.add(book.sha256);
        }
        if (publishedBooks.size > 0) {
          originalVerification = reusedOriginals > 0 ? 'metadataReused' : 'contentVerified';
        }
      }
      const createdAt = Date.now();
      const published = await this.publishCapturedMetadataPackage({
        provider,
        workDir,
        createdAt,
        captured,
        includeOriginals: effectiveIncludeOriginals,
        originalArchives,
        backupKind: auto === undefined ? 'manual' : 'auto',
        libraryId: expectedLibraryId,
        writerInstanceId: expectedWriterInstanceId,
        originalVerification,
      });
      if (published.state === 'exported') {
        await this.recordSuccess(
          createdAt, captured.packageSha256, provider.identity, businessDigest, effectiveIncludeOriginals,
          {
            remoteArchiveName: published.fileName,
            missingOriginalsCount: coverage?.missing ?? 0,
            missingOriginals: coverage?.missingOriginals ?? [],
            originalVerification,
          },
        );
        let cleanupFailedCount = 0;
        if (auto !== undefined && expectedLibraryId !== undefined && expectedLibraryId.length > 0 &&
          expectedWriterInstanceId !== undefined && expectedWriterInstanceId.length > 0) {
          cleanupFailedCount = await this.pruneArchives(provider.transport, workDir, {
            libraryId: expectedLibraryId,
            writerInstanceId: expectedWriterInstanceId,
            protectFileName: published.fileName,
          }, current);
          await this.recordCleanupStatus(cleanupFailedCount);
        }
        return {
          state: published.state,
          fileName: published.fileName,
          included: coverage?.included,
          missing: coverage?.missing,
          expectedOriginals: coverage?.expectedOriginals,
          missingOriginals: coverage?.missingOriginals,
          reusedOriginals,
          originalVerification,
          cleanupFailed: cleanupFailedCount > 0,
          cleanupFailedCount,
        };
      }
      return published;
    } finally {
      await this.unlinkDirectoryRecursive(workDir);
    }
  }

  private async measureOriginalCoverage(
    content: string,
    backupPassword: string,
    capturedBooks: ReadonlyArray<{ sha256: string }>,
  ): Promise<OriginalCoverageReport> {
    const inspect = await this.runtimeOwner.request('library.package.inspect', {
      content,
      password: backupPassword,
      includeLocalOriginals: true,
    });
    const rawOriginals = Array.isArray(inspect.data['localOriginals']) ?
      inspect.data['localOriginals'] as WebDavInspectLocalOriginalEntry[] : [];
    const expectedMap = new Map<string, string>();
    for (const entry of rawOriginals) {
      const original = entry.original;
      if (original === null || original === undefined ||
        typeof original.sha256 !== 'string' || typeof original.sourceFormat !== 'string' ||
        expectedMap.has(original.sha256)) {
        continue;
      }
      expectedMap.set(original.sha256, `${original.sha256.slice(0, 8)}.${original.sourceFormat}`);
    }
    const capturedSet = new Set<string>(capturedBooks.map((book): string => book.sha256));
    const missingOriginals: string[] = [];
    for (const [sha, label] of expectedMap.entries()) {
      if (!capturedSet.has(sha)) missingOriginals.push(label);
    }
    const included = capturedSet.size;
    return {
      expectedOriginals: Math.max(expectedMap.size, included + missingOriginals.length),
      included,
      missing: missingOriginals.length,
      missingOriginals,
    };
  }

  private async verifyRemoteRecoveryPoint(check: RemoteRecoveryPointCheck): Promise<string | undefined> {
    const matchesProbe = (probe: WebDavArchiveMetaProbe): boolean => {
      if (probe.status !== 'ok') return false;
      if (check.expectedLibraryId !== undefined && probe.libraryId !== check.expectedLibraryId) return false;
      if (check.expectedWriterInstanceId !== undefined && probe.writerInstanceId !== check.expectedWriterInstanceId) {
        return false;
      }
      if (probe.includeOriginals !== undefined && probe.includeOriginals !== check.effectiveIncludeOriginals) {
        return false;
      }
      if (check.matchesBusiness && check.auto.lastPackageSha256.length > 0) {
        return probe.packageSha256 === check.auto.lastPackageSha256;
      }
      return probe.packageSha256 === check.capturedPackageSha256;
    };
    if (check.auto.lastRemoteArchiveName !== undefined) {
      const probe = await check.transport.readArchiveMeta(check.auto.lastRemoteArchiveName, check.workDir);
      return matchesProbe(probe) ? check.auto.lastRemoteArchiveName : undefined;
    }
    const rows = await check.transport.listArchives();
    for (const row of rows) {
      const probe = await check.transport.readArchiveMeta(row.fileName, check.workDir);
      if (matchesProbe(probe)) return row.fileName;
    }
    return undefined;
  }

  private async recordSuccess(createdAt: number, checksum: string, providerIdentity: string,
    businessDigest?: string, includeOriginals?: boolean, metadata?: WebDavAutoBackupSuccessMetadata): Promise<void> {
    try {
      const context = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
      await recordWebDavAutoBackupSuccess(
        context, createdAt, checksum, providerIdentity, businessDigest, includeOriginals, metadata,
      );
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup success record failed: %{private}s', syncFailureMessage(error));
    }
  }

  private async recordCleanupStatus(failedCount: number): Promise<void> {
    try {
      const context = this.runtimeOwner.getUIAbilityContext().getApplicationContext();
      await recordWebDavAutoBackupCleanupStatus(context, failedCount);
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup cleanup status record failed: %{private}s', syncFailureMessage(error));
    }
  }

  private async pruneArchives(
    transport: WebDavLibraryBackup,
    workDir: string,
    owner: WebDavAutoBackupOwner,
    current: () => boolean,
  ): Promise<number> {
    let failedCount = 0;
    try {
      const rows = await transport.listArchives();
      if (rows.length <= WEBDAV_AUTO_BACKUP_RETENTION_LIMIT) return 0;
      const entries: WebDavAutoBackupRetentionEntry[] = [];
      for (const row of rows) {
        if (!current()) return failedCount;
        try {
          const probe = await transport.readArchiveMeta(row.fileName, workDir);
          if (probe.status === 'missing') continue;
          if (probe.status !== 'ok') {
            failedCount += 1;
            hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup retention protected unreadable archive: %{private}s',
              row.fileName);
            continue;
          }
          entries.push({
            fileName: row.fileName,
            libraryId: probe.libraryId,
            writerInstanceId: probe.writerInstanceId,
            backupKind: probe.backupKind,
          });
        } catch (error) {
          failedCount += 1;
          hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup retention metadata probe failed: %{private}s',
            syncFailureMessage(error));
        }
      }
      for (const name of selectWebDavAutoBackupPruneTargets(entries, owner, WEBDAV_AUTO_BACKUP_RETENTION_LIMIT)) {
        if (!current()) return failedCount;
        try {
          await transport.deleteBackupArchive(name);
        } catch (error) {
          failedCount += 1;
          hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup retention delete failed: %{private}s',
            syncFailureMessage(error));
        }
      }
    } catch (error) {
      failedCount += 1;
      hilog.warn(0x5244, 'Reader', 'WebDAV auto-backup retention prune failed: %{private}s', syncFailureMessage(error));
    }
    return failedCount;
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
        let inspect: { data: Record<string, unknown> };
        try {
          inspect = await this.runtimeOwner.request('library.package.inspect', {
            content: meta.content,
            password: provider.config.backupPassword,
            includeLocalOriginals: true,
          });
        } catch (error) {
          if (isPackageRejectedError(error)) return { state: 'passphraseError' };
          throw error;
        }
        const rawOriginals = Array.isArray(inspect.data['localOriginals']) ?
          inspect.data['localOriginals'] as WebDavInspectLocalOriginalEntry[] : [];
        const candidates: Array<{ sha256: string; byteLength: number; sourceFormat: string; version?: string }> = [];
        const sequentialSizeEntries: WebDavBackupOriginalSizeEntry[] = [];
        const seenShas = new Set<string>();
        for (const entry of rawOriginals) {
          const original = entry.original;
          if (original === null || original === undefined ||
            typeof original.sha256 !== 'string' || typeof original.byteLength !== 'number' ||
            typeof original.sourceFormat !== 'string') {
            continue;
          }
          const version = versions.get(original.sha256);
          if (meta.version === 4 && version === undefined) continue;
          // `.readerbackup` emits one payload per included row without SHA-256 deduplication;
          // `meta.content` is a conservative lower bound (omits JSON `rows` wrapper), and
          // `LocalRecoveryGateway.writeArchive()` enforces the exact header + `!canMaterialize()` check.
          sequentialSizeEntries.push({ sha256: original.sha256, byteLength: original.byteLength });
          if (seenShas.has(original.sha256)) continue;
          seenShas.add(original.sha256);
          candidates.push({
            sha256: original.sha256,
            byteLength: original.byteLength,
            sourceFormat: original.sourceFormat,
            version,
          });
        }
        if (computeSequentialRecoveryTotalBytes(
          recoveryUtf8(meta.content).length,
          sequentialSizeEntries,
          WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES,
        ) > LOCAL_RECOVERY_MAX_BYTES) {
          return { state: 'tooLarge', tooLargeScope: 'total' };
        }
        const availableOriginals = new Map<string, string>();
        for (const original of candidates) {
          const bookDest = `${workDir}/book-${original.sha256}`;
          const ok = await provider.transport.downloadBookArchive(
            original.sha256, bookDest, original.byteLength, provider.config.backupPassword, workDir, original.version);
          if (ok) {
            availableOriginals.set(original.sha256, bookDest);
          }
        }
        if (meta.version === 4 && availableOriginals.size !== versions.size) return { state: 'rejected' };
        const result = await recovery.stageWebDavBackup(
          provider.config.backupPassword, meta.content, meta.packageSha256, availableOriginals, current);
        if (result.state === 'tooLarge') return { state: 'tooLarge', tooLargeScope: 'total' };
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
      const rootDir = this.libraryDirectory(provider.identity);
      if (!(await fileIo.access(rootDir))) await fileIo.mkdir(rootDir, true);
      const workDir = `${rootDir}/work-delete-${Date.now()}`;
      await fileIo.mkdir(workDir, true);
      try {
        const identity = await this.runtimeOwner.readLibraryBackupIdentity();
        if (identity?.libraryId === undefined || identity.libraryId.length === 0) return { state: 'conflict' };
        const probe = await provider.transport.readArchiveMeta(row.fileName, workDir);
        if (probe.status !== 'ok' || probe.libraryId !== identity.libraryId) return { state: 'conflict' };
        await provider.transport.deleteBackupArchive(row.fileName);
        return { state: 'retirementCompleted' };
      } finally {
        await this.unlinkDirectoryRecursive(workDir);
      }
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
    request: MetadataPublicationRequest,
  ): Promise<SyncLibraryBackupResult> {
    const metaDoc: WebDavMetaDocument = {
      format: 'reader.webdav.meta',
      version: 4,
      libraryId: request.libraryId,
      writerInstanceId: request.writerInstanceId,
      backupKind: request.backupKind,
      originalVerification: request.originalVerification,
      createdAt: request.createdAt,
      packageSha256: request.captured.packageSha256,
      includeOriginals: request.includeOriginals,
      includedBooks: request.includeOriginals ? request.originalArchives.map((ref): string => ref.bookSha256) : undefined,
      originalArchives: request.originalArchives,
      content: request.captured.content,
    };
    const metaJsonPath = `${request.workDir}/meta.json`;
    const metaZipPath = `${request.workDir}/meta.zip`;
    await recoveryOutput(metaJsonPath, async (emit): Promise<void> => {
      await emit(recoveryUtf8(JSON.stringify(metaDoc)));
    });
    await compressToZip(metaJsonPath, metaZipPath);
    const zipSize = (await fileIo.stat(metaZipPath)).size;
    if (zipSize <= 0) return { state: 'failed' };
    if (zipSize > WEBDAV_META_ARCHIVE_MAX_BYTES) return { state: 'tooLarge', tooLargeScope: 'meta' };
    const zipSha256 = await recoveryHashFile(metaZipPath);
    try {
      const fileName = await request.provider.transport.publishMetadataZip(metaZipPath, zipSha256, zipSize, {
        createdAt: request.createdAt,
        libraryId: request.libraryId,
        writerInstanceId: request.writerInstanceId,
      });
      return { state: 'exported', fileName };
    } catch (error) {
      if (error instanceof WebDavLibraryBackupError && error.reason === 'tooLarge') {
        return { state: 'tooLarge', tooLargeScope: 'meta' };
      }
      throw error;
    }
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
    let allowInsecureTls = false;
    try {
      this.assertOwner();
      await this.credentials.requireConfigSettled();
      const saved = await this.credentials.loadSerializedState();
      const identity = libraryProviderIdentity(saved);
      if (identity === undefined) return { state: 'notConfigured' };
      const config: StoredWebDavConfig = validateStoredWebDavConfig(saved.config);
      allowInsecureTls = config.allowInsecureTls === true;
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
          case 'tlsError': return { state: 'tlsError', tlsInsecureAllowed: allowInsecureTls };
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
