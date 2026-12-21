import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  createReaderCoreRuntimeAsync,
  probeReaderCoreStorageAsync,
  type JsonObject,
  type ReaderCoreResultEvent,
  type ReaderCoreRuntime,
  type ReaderCoreStorageProbe,
} from '@reader/core-harmony';
import { errorMessageOf } from '../common/ErrorMessage';
import { verifyLocalBookOriginalReclaimable } from '../common/LocalBookImportContracts';
import {
  isManagedLibraryStorageFormat,
  readerCoreStartupConfig,
  requireCoreBuildIdentity,
  requireCoreStorageFormat,
  requireSourceSwitchRecoveryCount,
  requireStorageProbeIdentity,
  type CoreBuildIdentity,
} from './ReaderCoreStartupAdmission';
import type { PendingLocalImportFinalize } from './ReaderHostLocalBookAssets';
import type { ReaderHostRegistry } from './ReaderHostRegistry';
import { readerCoreRequestTimeoutMs } from './ReaderCoreRequestTimeout';
import type { ReaderPublicFixtureBridge } from './ReaderPublicFixtureBridge';
import { ReaderStartupTrace } from '../common/ReaderStartupTrace';
import { MangaImageTransferHost } from '../platform/reading-resources/MangaImagePlatform';
import { ReadingBodyImageHost, type MangaImageMetadataProof } from '../platform/reading-resources/ReadingBodyImageHost';
import { readerSystemMigrationNeedsRecovery } from '../backup/ReaderSystemMigrationFiles';
import { applicationFilesDirOf } from '../platform/storage/ReaderSandboxTopology';

const LOG_DOMAIN = 0x5244;

export type ReaderLegacySnapshotRecovery =
  'none' | 'unsupportedStorageFormat' | 'storageCapabilityUnavailable' | 'automaticImportDeferred';

export interface ReaderRuntimeStartupResult {
  runtime: ReaderCoreRuntime;
  capabilities: string[];
  legacySnapshotRecovery: ReaderLegacySnapshotRecovery;
}

export interface ReaderRuntimeStartupParams {
  readonly host: ReaderHostRegistry;
  readonly fixtures: ReaderPublicFixtureBridge;
  readonly capabilities: string[];
  readonly isCurrentStarting: () => boolean;
  readonly resetToNewOnOpenFailure: () => void;
}

/**
 * Performs Core storage admission, native runtime creation, capability negotiation,
 * legacy snapshot migration, and source-switch startup recovery.
 */
export async function startReaderCoreRuntime(params: ReaderRuntimeStartupParams): Promise<ReaderRuntimeStartupResult> {
  // Host file-existence checks are independent of native database open and
  // capability negotiation. Start them together, but consume the result
  // before the existing restore/source-switch/ready barrier.
  const legacyMigration = ReaderStartupTrace.measure('startup.legacy-marker',
    (): Promise<boolean> => params.host.needsLegacySnapshotMigration());
  // Native open can fail first. Keep an early marker failure observed while
  // retaining its original rejection for the admission barrier below.
  void legacyMigration.catch((): void => {});
  let runtime: ReaderCoreRuntime;
  let admittedBuild: CoreBuildIdentity;
  const isCurrent = params.isCurrentStarting;
  try {
    const filesDir = params.host.getContext().filesDir;
    const dataDirectory = params.fixtures.dataDirectory(filesDir);
    if (dataDirectory === undefined) throw new Error('PUBLIC_FIXTURE_STORAGE_NOT_ISOLATED');
    const storageProbe = await ReaderStartupTrace.measure('startup.storage-admission',
      (): Promise<ReaderCoreStorageProbe> => probeReaderCoreStorageAsync(dataDirectory, isCurrent));
    if (!isCurrent()) throw new Error('Reader Core startup cancelled after storage admission');
    admittedBuild = requireCoreBuildIdentity(storageProbe.buildIdentity);
    await requireStorageProbeIdentity(storageProbe, isCurrent,
      (): Promise<string> => params.host.readBundledRawFileText('reader-core-storage-identity.v1.json'));
    const startupConfig = readerCoreStartupConfig(dataDirectory, storageProbe.observation);
    runtime = await ReaderStartupTrace.measure('startup.native-open',
      (): Promise<ReaderCoreRuntime> => createReaderCoreRuntimeAsync(startupConfig, isCurrent));
  } catch (error) {
    params.resetToNewOnOpenFailure();
    throw error;
  }
  // The host may stream negotiated binary responses into Core-owned assets;
  // the bridge is installed only after the runtime owns its native handle.
  try {
    params.host.setResponseAssetBridge(runtime.assetBridge());
    runtime.setCapabilityRouter(params.host.createCapabilityRouter());
    ReadingBodyImageHost.instance.setMangaMetadataInspector((bytes: Uint8Array, digest: string, current: () => boolean): Promise<MangaImageMetadataProof> =>
      MangaImageTransferHost.instance.inspect(bytes, digest,
        (inspectParams: JsonObject): Promise<ReaderCoreResultEvent> => runtime.request('manga.resource.inspect', inspectParams,
          { timeoutMs: 15000, shouldCancel: (): boolean => !current() }), current));
    // Build identity and the Host migration marker are independent reads.
    // Settle them together before the optional restore barrier.
    const startupReads = await Promise.all([
      ReaderStartupTrace.measure('startup.core-info', (): Promise<ReaderCoreResultEvent> =>
        runtime.request('core.info', {}, { timeoutMs: 5000 })),
      legacyMigration,
    ]);
    const coreInfo = startupReads[0];
    const capabilitiesRaw = coreInfo.data['capabilities'];
    const parsedCapabilities: string[] = [];
    if (Array.isArray(capabilitiesRaw)) {
      for (const capability of capabilitiesRaw) {
        if (typeof capability === 'string') parsedCapabilities.push(capability);
      }
    }
    const buildIdentity = requireCoreBuildIdentity(coreInfo.data['buildIdentity']);
    if (buildIdentity.buildId !== admittedBuild.buildId) {
      throw new Error('Reader Core build changed after storage admission');
    }
    const storageFormat = requireCoreStorageFormat(coreInfo.data['storageFormat']);
    const sqliteUserVersion = coreInfo.data['sqliteUserVersion'];
    if (typeof sqliteUserVersion === 'number' && Number.isSafeInteger(sqliteUserVersion) &&
      sqliteUserVersion > 0 && sqliteUserVersion <= 0x7fffffff) {
      buildIdentity.sqliteUserVersion = sqliteUserVersion;
    }
    const hostCapabilities: JsonObject = {
      capabilities: params.capabilities,
      platform: 'harmonyos',
    };
    const hostExtensions: string[] = [];
    if (parsedCapabilities.includes('host.http.timeout.v1')) {
      hostExtensions.push('http.execute.timeoutMs.v1');
    }
    if (parsedCapabilities.includes('cover.decode.transfer.v1')) {
      hostExtensions.push('cover.decode.transfer.v1');
    }
    if (hostExtensions.length > 0) {
      hostCapabilities['extensions'] = hostExtensions;
    }
    // Publish the negotiated extensions once. A second unconditional call
    // used to race the first before Core's capability list was known.
    await ReaderStartupTrace.measure('startup.host-capabilities', (): Promise<ReaderCoreResultEvent> =>
      runtime.request('runtime.setHostCapabilities', hostCapabilities, { timeoutMs: 5000 }));
    hilog.info(LOG_DOMAIN, 'Reader', 'Core build identity: %{public}s', JSON.stringify(buildIdentity));
    let legacySnapshotRecovery: ReaderLegacySnapshotRecovery = 'none';
    if (startupReads[1]) {
      // Portable export/restore support is not permission to replay this old
      // Host file into a managed library. Keep its original data and
      // migration marker intact; any explicit import remains Core-owned.
      const operation = storageFormat?.capabilities;
      if (operation === undefined || storageFormat?.format !== 'legacy' || !operation.legacyHostImport) {
        legacySnapshotRecovery = operation === undefined ? 'storageCapabilityUnavailable' :
          isManagedLibraryStorageFormat(storageFormat?.format)
            ? 'automaticImportDeferred' : 'unsupportedStorageFormat';
        hilog.warn(LOG_DOMAIN, 'Reader', 'Legacy snapshot migration deferred: %{public}s', legacySnapshotRecovery);
      } else {
        await ReaderStartupTrace.measure('startup.legacy-restore', (): Promise<ReaderCoreResultEvent> =>
          runtime.request('runtime.storage.restore', {}, { timeoutMs: readerCoreRequestTimeoutMs('runtime.storage.restore') }));
        await ReaderStartupTrace.measure('startup.legacy-marker-write', (): Promise<void> =>
          params.host.markLegacySnapshotMigrated());
      }
    }
    // A source switch is not admitted to the restored route until its first
    // canonical target progress atomically finalizes the Core transaction.
    // Recover before publishing this runtime so a cold-start page can never
    // observe the tentative shelf identity or retain a UI-owned journal.
    const recovery = await ReaderStartupTrace.measure('startup.source-switch-recovery', (): Promise<ReaderCoreResultEvent> =>
      runtime.request('source.switch.recover', {}, { timeoutMs: 30000 }));
    const recoveredCount = requireSourceSwitchRecoveryCount(recovery.data['recovered']);
    hilog.info(LOG_DOMAIN, 'Reader', 'Core source-switch startup recovery count: %{public}d', recoveredCount);
    // `close()` may have begun while Host capability setup/restore awaited.
    // Never publish a ready runtime after teardown has claimed this owner.
    if (!isCurrent()) {
      throw new Error('Reader Core runtime was closed during startup');
    }
    return { runtime, capabilities: parsedCapabilities, legacySnapshotRecovery };
  } catch (error) {
    params.host.setResponseAssetBridge(undefined);
    try {
      runtime.close();
    } catch (_) {
      // Preserve the setup/restore failure that the caller can act on.
    }
    params.resetToNewOnOpenFailure();
    throw error;
  }
}

export async function recoverPendingLocalImportFinalizes(
  host: ReaderHostRegistry,
  runtime: ReaderCoreRuntime,
  isReady: () => boolean,
): Promise<void> {
  const shouldCancel = (): boolean => !isReady();
  let pending: PendingLocalImportFinalize[];
  try {
    pending = await host.localBooks.readPendingLocalImportFinalizes();
  } catch (_) {
    // Keep a corrupt queue for forensic repair, but never make startup
    // fail or print its opaque token contents.
    hilog.error(LOG_DOMAIN, 'Reader', 'Pending local import finalize queue could not be loaded');
    return;
  }

  let finalized = 0;
  let deferred = 0;
  for (const entry of pending) {
    // A close leaves undispatched receipts durable for the next owner.
    if (shouldCancel()) break;
    try {
      const result = await runtime.request(
        'import.finalize',
        { rollbackToken: entry.rollbackToken },
        { timeoutMs: readerCoreRequestTimeoutMs('import.finalize'), shouldCancel },
      );
      if (shouldCancel()) break;
      const data = result.data;
      if (data['kind'] !== 'localBook' || typeof data['data'] !== 'object' || data['data'] === null ||
        (data['data'] as JsonObject)['finalized'] !== true) {
        deferred += 1;
        continue;
      }
    } catch (error) {
      if (shouldCancel()) break;
      // Never treat error text ("local book journal unavailable") as finalized
      // without corroborating via import.transaction.query(transactionId).
      const decision = await queryImportTransactionDecision(runtime, entry.transactionId, shouldCancel);
      if (shouldCancel()) break;
      if (decision === 'finalized') {
        try {
          await host.localBooks.removePendingLocalImportFinalize(entry.transactionId);
          finalized += 1;
        } catch (_) {
          deferred += 1;
        }
        continue;
      }
      if (decision === 'rolled_back') {
        // Rolled back is settled (no finalize to perform), NOT a finalized success.
        try {
          await host.localBooks.removePendingLocalImportFinalize(entry.transactionId);
        } catch (_) {
          deferred += 1;
        }
        continue;
      }
      deferred += 1;
      continue;
    }
    try {
      await host.localBooks.removePendingLocalImportFinalize(entry.transactionId);
      finalized += 1;
    } catch (_) {
      // Core accepted the cleanup, but retain the queue entry if the atomic
      // removal failed; a later idempotent retry can finish the file repair.
      deferred += 1;
    }
  }
  if (pending.length > 0) {
    hilog.info(LOG_DOMAIN, 'Reader',
      'Pending local import finalize recovery: queued=%{public}d finalized=%{public}d deferred=%{public}d',
      pending.length, finalized, deferred);
  }
  if (shouldCancel() || deferred > 0) return;
  const hostContext = (host as { getContext?: () => { filesDir?: string; getApplicationContext?: () => { filesDir?: string } } | undefined }).getContext?.();
  const filesDir = hostContext !== undefined
    ? (hostContext.getApplicationContext ? applicationFilesDirOf(hostContext as never) : hostContext.filesDir)
    : undefined;
  if (typeof filesDir === 'string' && filesDir.length > 0 && await readerSystemMigrationNeedsRecovery(filesDir)) {
    hilog.info(LOG_DOMAIN, 'Reader', 'Deferring local-book stage reconciliation while system migration recovery is pending');
    return;
  }
  if (shouldCancel()) return;
  let localBookIds: Set<string> | undefined;
  try {
    const shelf = await runtime.request('bookshelf.list', { sourceId: 'local' },
      { timeoutMs: readerCoreRequestTimeoutMs('bookshelf.list'), shouldCancel });
    const books = shelf.data['books'];
    const total = shelf.data['total'];
    if (Array.isArray(books) && typeof total === 'number' && Number.isSafeInteger(total) &&
      total >= 0 && books.length === total) {
      const parsedIds = new Set<string>();
      let valid = true;
      for (const row of books) {
        if (typeof row === 'object' && row !== null && !Array.isArray(row) &&
          typeof (row as JsonObject)['bookId'] === 'string' &&
          ((row as JsonObject)['bookId'] as string).length > 0) {
          parsedIds.add((row as JsonObject)['bookId'] as string);
        } else {
          valid = false;
          break;
        }
      }
      if (valid) localBookIds = parsedIds;
    }
  } catch (_) {
    // Unavailable or partial shelf listing leaves staged files deferred rather than risking deletion.
  }
  if (shouldCancel()) return;
  const inspectExpectedLocalBook = async (bookId: string): Promise<boolean | undefined> => {
    if (shouldCancel() || localBookIds === undefined) return undefined;
    if (localBookIds.has(bookId)) return true;
    // Crash between `import.persist` and `bookshelf.upsertBook` leaves the local book
    // committed in Core storage (`local_book.toc`) even though it is not yet on the shelf.
    try {
      const tocResult = await runtime.request('local_book.toc', { bookId },
        { timeoutMs: readerCoreRequestTimeoutMs('local_book.toc'), shouldCancel });
      if (shouldCancel()) return undefined;
      const data = tocResult?.data;
      if (typeof data === 'object' && data !== null && !Array.isArray(data) &&
        data['sourceId'] === 'local' &&
        data['bookId'] === bookId &&
        Array.isArray(data['toc'])) {
        return true;
      }
      hilog.warn(LOG_DOMAIN, 'Reader', 'Retaining local original (fail-closed): malformed local_book.toc response');
      return undefined;
    } catch (error) {
      if (!shouldCancel() && isLocalBookNotMaterializedError(error, bookId)) {
        const verdict = await verifyLocalBookOriginalReclaimable(
          runtime,
          bookId,
          undefined,
          {
            timeoutMs: readerCoreRequestTimeoutMs('local_book.original.reclaim.verify'),
            shouldCancel,
          },
        );
        if (!shouldCancel() && verdict.reclaimable) {
          return false;
        }
        hilog.info(
          LOG_DOMAIN,
          'Reader',
          'Retaining local original (fail-closed): reason=%{public}s blockers=%{public}d',
          verdict.reason,
          verdict.blockerCount,
        );
      }
      return undefined;
    }
  };
  await host.localBooks.reconcileAbandonedStagesWithCore(inspectExpectedLocalBook);
  if (shouldCancel() || localBookIds === undefined) return;
  await host.localBooks.reconcileOrphanLocalBookAssetsWithCore(inspectExpectedLocalBook);
}

function isLocalBookNotMaterializedError(error: unknown, bookId: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const event = (error as { event?: unknown })['event'];
  if (typeof event !== 'object' || event === null) return false;
  const structured = (event as { error?: unknown })['error'];
  if (typeof structured !== 'object' || structured === null) return false;
  const code = (structured as { code?: unknown })['code'];
  const details = (structured as { details?: unknown })['details'];
  if (code !== 'INVALID_PARAMS' || typeof details !== 'object' || details === null) {
    return false;
  }
  const sourceId = (details as { sourceId?: unknown })['sourceId'];
  const detailBookId = (details as { bookId?: unknown })['bookId'];
  const chapterIndex = (details as { chapterIndex?: unknown })['chapterIndex'];
  return sourceId === 'local' && detailBookId === bookId && chapterIndex === undefined;
}

export type ImportTransactionQueryDecision =
  | 'omitted'
  | 'committed_with_token'
  | 'committed_without_token'
  | 'rolled_back'
  | 'finalized'
  | 'invalid'
  | 'unavailable';

/**
 * Classify `import.transaction.query(transactionId)` per SPEC_2 §4.2 (all 7 branches).
 * Missing/omitted receipt, committed (with or without rollbackToken), malformed/wrong
 * identity, and unavailable errors are all strictly distinct from `finalized`.
 */
export function classifyImportTransactionQueryResponse(
  data: JsonObject | undefined,
  expectedTransactionId: string,
): ImportTransactionQueryDecision {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return 'invalid';
  }
  const receipt = data['receipt'];
  if (receipt === undefined || receipt === null) {
    return 'omitted';
  }
  if (typeof receipt !== 'object' || Array.isArray(receipt)) {
    return 'invalid';
  }
  const rec = receipt as JsonObject;
  if (rec['transactionId'] !== expectedTransactionId) {
    return 'invalid';
  }
  const status = rec['status'];
  if (status === 'finalized') {
    return 'finalized';
  }
  if (status === 'rolledBack') {
    return 'rolled_back';
  }
  if (status === 'committed') {
    const token = rec['rollbackToken'];
    if (token === undefined || token === null) {
      return 'committed_without_token';
    }
    if (typeof token === 'object' && !Array.isArray(token)) {
      const envelope = token as JsonObject;
      const body = envelope['token'];
      if (envelope['kind'] === 'localBook' &&
        typeof body === 'object' && body !== null && !Array.isArray(body) &&
        (body as JsonObject)['transactionId'] === expectedTransactionId &&
        'journal' in body) {
        return 'committed_with_token';
      }
    }
    return 'invalid';
  }
  return 'invalid';
}

async function queryImportTransactionDecision(
  runtime: ReaderCoreRuntime,
  transactionId: string,
  shouldCancel: () => boolean,
): Promise<ImportTransactionQueryDecision> {
  try {
    const result = await runtime.request(
      'import.transaction.query',
      { transactionId },
      { timeoutMs: readerCoreRequestTimeoutMs('import.finalize'), shouldCancel },
    );
    return classifyImportTransactionQueryResponse(result.data, transactionId);
  } catch (_) {
    return 'unavailable';
  }
}
