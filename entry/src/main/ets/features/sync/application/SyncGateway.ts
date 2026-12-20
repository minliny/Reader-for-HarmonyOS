import { hilog } from '@kit.PerformanceAnalysisKit';
import { safeDecodePathname, SyncWriteObservation } from './SyncOperationProjection';
import { SyncHostConfigurationGateway, type SyncHostConfiguration } from './SyncHostConfiguration';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import type { JsonObject } from '@reader/core-harmony';
import util from '@ohos.util';
import url from '@ohos.url';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { buildResponse } from '../../../platform/network/HttpExecuteCodec';
import { HttpExecuteHost } from '../../../platform/network/HttpExecuteHost';
import { LocalRecoveryGateway } from '../../bookshelf/application/LocalRecoveryGateway';
import {
  type StoredWebDavConfig,
  type StoredWebDavState,
  type WebDavBackupJournal,
  WebDavConfiguration,
} from './WebDavConfiguration';
import { WebDavRecordFormatError } from './WebDavCredentialStore';
import { SyncLibraryBackupCoordinator } from './SyncLibraryBackupCoordinator';
import type { WebDavRestoreAnchor, WebDavRestoreRecovery } from './WebDavRestoreAnchor';
import {
  assertWebDavTransactionIdentity,
  buildWebDavAuthorization,
  copySyncSnapshot,
  decodeWebDavBackupReceipt,
  decodeWebDavConflict,
  decodeWebDavTransaction,
  DEFAULT_SYNC_SNAPSHOT,
  isAlreadyClosedWebDavTransactionError,
  isWebDavStorageLimitStatus,
  isWebDavTlsError,
  MAX_TRANSACTION_STEPS,
  requireSyncJsonObject,
  requireWebDavBaseUrl,
  requireWebDavCredentialPair,
  requireWebDavDirectory,
  reuseWebDavSecret,
  syncFailureMessage,
  validateStoredWebDavConfig,
  WEBDAV_AUTH_FAILED,
  WEBDAV_INSUFFICIENT_STORAGE,
  WEBDAV_NOT_CONFIGURED,
  WEBDAV_PROVIDER_CHANGED,
  WEBDAV_READBACK_FAILED,
  WEBDAV_RESTORE_PENDING,
  WEBDAV_RETENTION_UNOWNED,
  WEBDAV_TLS_FAILED,
  WEBDAV_TLS_HANDSHAKE_FAILED,
  type CoreWebDavTransaction,
  type SyncBackupQuery,
  type SyncBackupReceipt,
  type SyncBackupResult,
  type SyncHistoryEntry,
  type SyncRestoreConflict,
  type SyncRestoreResult,
  type SyncSaveResult,
  type SyncSnapshot,
  type SyncTestResult,
} from './SyncWebDavCodec';

export {
  DEFAULT_SYNC_SNAPSHOT,
  syncFailureMessage,
  type SyncBackupReceipt,
  type SyncBackupResult,
  type SyncHistoryEntry,
  type SyncRestoreConflict,
  type SyncRestoreResult,
  type SyncSaveResult,
  type SyncSnapshot,
  type SyncTestResult,
} from './SyncWebDavCodec';

function sameWebDavConfig(left: StoredWebDavConfig, right: StoredWebDavConfig): boolean {
  return left.url === right.url && left.directory === right.directory && left.user === right.user &&
    left.password === right.password && left.backupPassword === right.backupPassword &&
    (left.allowInsecureTls === true) === (right.allowInsecureTls === true);
}

/**
 * Foreground WebDAV product gateway.
 *
 * Core owns every transaction phase: configuration-only AES package creation, backup naming,
 * retention, restore selection, conflict and resolution. The Host owns only
 * AssetStore, real HTTP execution and forwarding Core's opaque storage-apply
 * descriptor through the standard runtime command.
 */
export class SyncGateway {
  private readonly hostConfiguration: SyncHostConfigurationGateway;
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private readonly credentials: WebDavConfiguration;
  readonly library: SyncLibraryBackupCoordinator;
  private pendingRestoreTransactionId: string = '';
  private pendingRestoreConfig: StoredWebDavState | undefined = undefined;
  private disposePendingRestoreReset: (() => void) | undefined = undefined;
  private static readonly restoreRecoveries: WeakMap<ReaderRuntimeOwner, Promise<boolean>> = new WeakMap();

  constructor(
    runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current(),
    credentials: WebDavConfiguration = WebDavConfiguration.instance,
    hostConfiguration: SyncHostConfigurationGateway = new SyncHostConfigurationGateway(),
  ) {
    this.runtimeOwner = runtimeOwner;
    this.credentials = credentials;
    this.hostConfiguration = hostConfiguration;
    this.library = new SyncLibraryBackupCoordinator(runtimeOwner, credentials);
  }

  runAutoLibraryBackup(trigger: 'foreground' | 'background',
    current: () => boolean, retryAttemptAt?: number, recordAttempt?: (at: number) => void): Promise<'skipped' | 'unchanged' | 'exported' | 'failed'> {
    return this.library.runAutoLibraryBackup(trigger, new LocalRecoveryGateway(this.runtimeOwner), current, retryAttemptAt, recordAttempt);
  }

  async resumeLibraryConfiguration(operationId: string, current: () => boolean, urlValue?: string,
    user?: string, password?: string, backupPassword?: string, directory?: string, allowInsecureTls?: boolean): Promise<boolean> {
    try {
      await this.continueConfigSave(operationId, new SyncWriteObservation(), current,
        urlValue, user, password, backupPassword, directory, allowInsecureTls);
      return true;
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WebDAV resumeLibraryConfiguration failed: %{private}s', syncFailureMessage(error));
      return false;
    }
  }

  /** Runs before presenting the app and before any new sync. The durable
   * Core receipt proves whether the atomic Core apply happened, independently
   * of the old process's transient WebDAV transaction or lost response. */
  recoverInterruptedRestore(observation?: SyncWriteObservation): Promise<boolean> {
    const existing = SyncGateway.restoreRecoveries.get(this.runtimeOwner);
    if (existing !== undefined) {
      if (observation === undefined) return existing;
      return existing.then((recovered: boolean): boolean => {
        if (recovered) {
          observation.coreApplied = true; observation.hostApplied = true; observation.completed = true;
          if (observation.write.dispatchedCount === 0) observation.write.dispatched();
          if (observation.write.confirmation() !== 'confirmed') observation.write.confirmed();
        }
        return recovered;
      });
    }
    return this.trackRestore(this.recoverRestoreJournal(observation));
  }

  private trackRestore(recovery: Promise<boolean>): Promise<boolean> {
    SyncGateway.restoreRecoveries.set(this.runtimeOwner, recovery);
    void recovery.finally((): void => {
      if (SyncGateway.restoreRecoveries.get(this.runtimeOwner) === recovery) SyncGateway.restoreRecoveries.delete(this.runtimeOwner);
    }).catch((): void => {});
    return recovery;
  }

  private async recoverRestoreJournal(observation?: SyncWriteObservation): Promise<boolean> {
    this.assertOwner();
    const journal = await this.credentials.loadRestoreJournal();
    this.assertOwner();
    let recovered = false;
    if (journal !== undefined) {
      recovered = await this.settleRestoreAnchor(journal, observation);
      await this.credentials.clearRestoreJournal(journal.operationId);
    }
    this.assertOwner();
    const fileAnchor = await this.credentials.loadLegacyFileRestoreAnchor();
    if (fileAnchor === undefined) return recovered;
    if (fileAnchor.operationId === journal?.operationId && fileAnchor.checksum === journal.checksum) {
      await this.credentials.retireLegacyFileRestoreAnchor();
      return recovered;
    }
    // Old Core receipts survive a successful Host delivery. Without an active
    // Preferences intent the file cannot authorize applying the old settings.
    const receipt = await this.queryRestoreReceipt(fileAnchor);
    if (receipt.phase === 'restoreReceiptMissing') {
      await this.abortBestEffort(fileAnchor.operationId);
      await this.credentials.retireLegacyFileRestoreAnchor();
    } else if (receipt.phase === 'restoreReceiptPresent') {
      await this.credentials.archiveLegacyFileRestoreAnchor();
    } else {
      throw new Error('恢复记录状态无效');
    }
    return recovered;
  }

  private async queryRestoreReceipt(journal: WebDavRestoreAnchor): Promise<CoreWebDavTransaction> {
    this.assertOwner();
    const queried = await this.runtimeOwner.request('sync.webdav.transaction.commit', {
      transactionId: journal.operationId, appliedChecksum: journal.checksum, queryOnly: true,
    });
    this.assertOwner();
    const receipt = decodeWebDavTransaction(queried.data, this.hostConfiguration);
    assertWebDavTransactionIdentity(journal.operationId, receipt.transactionId, 'WebDAV restore receipt');
    return receipt;
  }

  private async settleRestoreAnchor(
    journal: WebDavRestoreRecovery,
    observation?: SyncWriteObservation,
  ): Promise<boolean> {
    const receipt = await this.queryRestoreReceipt(journal);
    if (receipt.phase === 'restoreReceiptMissing') {
      // Core config and receipt are one atomic SQLite replacement. With no
      // receipt, no Host choice has been applied: discard only the intent.
      await this.abortBestEffort(journal.operationId);
      return false;
    }
    if (receipt.phase !== 'restoreReceiptPresent') throw new Error('恢复记录状态无效');
    if (observation !== undefined) {
      observation.coreApplied = true;
      if (observation.write.dispatchedCount === 0) observation.write.dispatched();
      if (observation.write.confirmation() !== 'confirmed') observation.write.confirmed();
    }
    const host = receipt.hostConfig === undefined ? undefined : this.hostConfiguration.decode(receipt.hostConfig);
    await this.completeRestore(journal, host, observation);
    if (observation !== undefined) observation.completed = true;
    return true;
  }

  /** Only an exact Core commit receipt releases the Host restore anchor. */
  private async completeRestore(anchor: WebDavRestoreRecovery, host: SyncHostConfiguration | undefined,
    observation?: SyncWriteObservation): Promise<CoreWebDavTransaction> {
    this.assertOwner();
    if (host !== undefined && !anchor.hostDelivered) {
      await this.hostConfiguration.apply(host, anchor.operationId);
    }
    if (observation !== undefined) observation.hostApplied = true;
    this.assertOwner();
    const event = await this.runtimeOwner.request('sync.webdav.transaction.commit', {
      transactionId: anchor.operationId, appliedChecksum: anchor.checksum, hostConfigApplied: host !== undefined,
    });
    const result = decodeWebDavTransaction(event.data, this.hostConfiguration);
    assertWebDavTransactionIdentity(anchor.operationId, result.transactionId, 'WebDAV restore receipt commit');
    this.assertOwner();
    if (result.status !== 'completed' || result.phase !== 'restoreCompleted') throw new Error('未能确认恢复完成');
    return result;
  }

  async loadSnapshot(recover: boolean = true): Promise<SyncSnapshot> {
    this.assertOwner();
    if (recover) await this.recoverInterruptedRestore();
    const configSaveIntent = await this.credentials.loadConfigIntent();
    let state: StoredWebDavState;
    try {
      state = await this.credentials.loadSerializedState();
    } catch (error) {
      if (configSaveIntent === undefined || !(error instanceof SyntaxError || error instanceof WebDavRecordFormatError)) {
        throw error;
      }
      hilog.warn(0x5244, 'Reader', 'WebDAV state unreadable with pending config intent, falling back to empty config: %{private}s',
        syncFailureMessage(error));
      state = { config: null };
    }
    const configSaveHeadMatchesOriginal = configSaveIntent !== undefined && state.config !== null && state.saveOperationId === configSaveIntent.operationId && state.savePayloadHash === configSaveIntent.payloadHash;
    let configSavePayloadAvailable = false;
    if (configSaveIntent !== undefined) {
      try {
        configSavePayloadAvailable = await this.credentials.canContinueConfigIntent(configSaveIntent.operationId);
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof WebDavRecordFormatError)) throw error;
        hilog.warn(0x5244, 'Reader', 'WebDAV config intent payload unreadable, treating as unavailable: %{private}s',
          syncFailureMessage(error));
        configSavePayloadAvailable = false;
      }
    }
    const canContinueConfigSave = configSaveIntent !== undefined && !configSaveHeadMatchesOriginal;
    const config = state.config;
    const backupReceipt = await this.reconcileBackupReceipt(false);
    const restoreRecoveryOperationId = (await this.credentials.loadRestoreJournal())?.operationId;
    this.assertOwner();
    const snapshot = copySyncSnapshot(DEFAULT_SYNC_SNAPSHOT);
    snapshot.backupReceipt = backupReceipt;
    snapshot.restoreRecoveryOperationId = restoreRecoveryOperationId;
    snapshot.configSaveIntent = configSaveIntent;
    snapshot.configSaveHeadMatchesOriginal = configSaveHeadMatchesOriginal;
    snapshot.canContinueConfigSave = canContinueConfigSave;
    snapshot.configSavePayloadAvailable = configSavePayloadAvailable;
    if (config === null) snapshot.statusMessage = WEBDAV_NOT_CONFIGURED;
    else {
      snapshot.webdavUrl = config.url;
      snapshot.webdavUser = config.user;
      snapshot.webdavPath = config.directory;
      snapshot.allowInsecureTls = config.allowInsecureTls === true;
      snapshot.configSaveOperationId = state.saveOperationId;
      snapshot.statusMessage = config.backupPassword.length === 0 ?
        '已加载安全配置（缺少独立备份加密密码，保存时请补充）' : '已加载安全配置';
    }
    return snapshot;
  }

  async saveConfig(
    urlValue: string,
    userValue: string,
    passValue: string,
    backupPassValue: string,
    directoryValue: string,
    observation?: SyncWriteObservation,
    admitted?: () => boolean,
    allowInsecureTls?: boolean,
  ): Promise<SyncSaveResult> {
    try {
      if (SyncLibraryBackupCoordinator.isOperationActive(this.runtimeOwner)) throw new Error('WebDAV library operation active');
      let existing: StoredWebDavConfig | null = null;
      try {
        existing = await this.credentials.loadSerialized();
      } catch (error) {
        hilog.warn(0x5244, 'Reader', 'WebDAV existing config unreadable before save, proceeding without secret reuse: %{private}s', syncFailureMessage(error));
      }
      const normalizedUrl = requireWebDavBaseUrl(urlValue);
      const user = userValue.trim();
      const password = reuseWebDavSecret(passValue, existing, normalizedUrl, user, false);
      const backupPassword = reuseWebDavSecret(backupPassValue, existing, normalizedUrl, user, true);
      const config: StoredWebDavConfig = {
        url: normalizedUrl,
        user,
        password,
        backupPassword,
        directory: requireWebDavDirectory(directoryValue),
      };
      if (allowInsecureTls === true ||
        (allowInsecureTls === undefined && existing?.url === normalizedUrl && existing.allowInsecureTls === true)) {
        config.allowInsecureTls = true;
      }
      requireWebDavCredentialPair(config);
      if (config.backupPassword.length === 0) {
        throw new Error('请设置独立的备份加密密码');
      }
      const changed = existing === null || !sameWebDavConfig(existing, config);
      const priorBackup = changed ? await this.credentials.loadBackupJournal() : undefined;
      if (!changed) await this.requireBackupSettled();
      this.assertAdmission(admitted);
      const operationId = util.generateRandomUUID(true);
      if (observation !== undefined) observation.operationId = operationId;
      await this.credentials.save(config, observation?.write, (): boolean => this.isOwner() && (admitted === undefined || admitted()), operationId);
      if (observation !== undefined) observation.configReceiptQualified = true;
      if (priorBackup !== undefined) await this.abandonBackupJournal(priorBackup.operationId);
      const snapshot = copySyncSnapshot(DEFAULT_SYNC_SNAPSHOT);
      snapshot.webdavUrl = config.url;
      snapshot.webdavUser = config.user;
      snapshot.webdavPath = config.directory;
      if (config.allowInsecureTls === true) snapshot.allowInsecureTls = true;
      snapshot.statusMessage = '配置已写入系统安全存储';
      return { ok: true, snapshot };
    } catch (error) {
      return { ok: false, error: syncFailureMessage(error) };
    }
  }

  async reconcileSavedConfig(operationId: string): Promise<boolean> {
    this.assertOwner();
    const intent = await this.credentials.loadConfigIntent();
    if (intent !== undefined && intent.operationId !== operationId) return false;
    if (intent !== undefined && await this.credentials.reconcileConfigIntent((): boolean => this.isOwner()) !== undefined) return false;
    const confirmed = await this.credentials.hasSaveReceipt(operationId);
    this.assertOwner();
    return confirmed;
  }

  async continueConfigSave(operationId: string, observation: SyncWriteObservation, admitted?: () => boolean,
    urlValue?: string, userValue?: string, passValue?: string, backupPassValue?: string, directoryValue?: string,
    allowInsecureTls?: boolean): Promise<void> {
    this.assertAdmission(admitted);
    observation.operationId = operationId;
    let original: StoredWebDavConfig | undefined;
    if (!await this.credentials.canContinueConfigIntent(operationId)) {
      // Missing original secure staging is recoverable only with the complete
      // exact input. Never reuse a different old envelope's secrets here.
      if (urlValue === undefined || userValue === undefined || passValue === undefined || backupPassValue === undefined || directoryValue === undefined) throw new Error('请重新填写原配置后继续原操作');
      original = { url: requireWebDavBaseUrl(urlValue), user: userValue.trim(), password: passValue,
        backupPassword: backupPassValue, directory: requireWebDavDirectory(directoryValue), allowInsecureTls };
      requireWebDavCredentialPair(original);
      if (original.backupPassword.length === 0) throw new Error('请重新填写原备份加密密码');
    }
    await this.credentials.continueConfigIntent(operationId, observation.write,
      (): boolean => this.isOwner() && (admitted === undefined || admitted()), original);
    observation.configReceiptQualified = true; observation.completed = true;
  }

  async abandonConfigSave(operationId: string, admitted?: () => boolean): Promise<void> {
    this.assertAdmission(admitted);
    await this.credentials.abandonConfigIntent(operationId,
      (): boolean => this.isOwner() && (admitted === undefined || admitted()));
  }

  async testConnection(
    urlValue: string,
    userValue: string,
    passValue: string,
    directoryValue: string,
    admitted?: () => boolean,
    allowInsecureTls?: boolean,
  ): Promise<SyncTestResult> {
    let usedInsecureTls = allowInsecureTls === true;
    try {
      const config = await this.resolveConnectionConfig(urlValue, userValue, passValue, directoryValue, allowInsecureTls);
      usedInsecureTls = config.allowInsecureTls === true;
      const auth = buildWebDavAuthorization(config);
      const propfind = async (dir: string): Promise<number> => {
        const plan = await this.runtimeOwner.request('sync.webdav.directory.list.plan', {
          baseUrl: config.url,
          directory: dir,
        });
        const req = requireSyncJsonObject(plan.data['request'], 'WebDAV PROPFIND');
        const headers: JsonObject = req['headers'] === undefined ? {} : requireSyncJsonObject(req['headers'], 'WebDAV 请求头');
        if (auth !== undefined) headers['Authorization'] = auth;
        req['url'] = `${config.url}${dir === '/' ? '' : dir}/`;
        req['headers'] = headers;
        const resp = await HttpExecuteHost.instance.executeWebDav(
          config.url,
          req,
          2 * 1024 * 1024,
          admitted === undefined ? undefined : (): boolean => !admitted(),
          config.allowInsecureTls === true,
        );
        return resp.status;
      };
      const status = await propfind(config.directory);
      if (status === 207) return { ok: true, note: 'WebDAV 连接成功' };
      if (status === 401 || status === 403) return { ok: false, error: 'WebDAV 认证失败，请核对账号与密码' };
      if (status === 404 && config.directory !== '/') {
        const rootStatus = await propfind('/');
        if (rootStatus === 207) {
          return { ok: true, note: 'WebDAV 连接成功（备份目录将在首次备份时自动创建）' };
        }
        if (rootStatus === 401 || rootStatus === 403) return { ok: false, error: 'WebDAV 认证失败，请核对账号与密码' };
      }
      return { ok: false, error: `WebDAV 连接失败（HTTP ${status}）` };
    } catch (error) {
      if (isWebDavTlsError(error)) {
        return { ok: false, error: usedInsecureTls ? WEBDAV_TLS_HANDSHAKE_FAILED : WEBDAV_TLS_FAILED };
      }
      return { ok: false, error: syncFailureMessage(error) };
    }
  }

  async triggerBackup(observation?: SyncWriteObservation, admitted?: () => boolean): Promise<SyncBackupResult> {
    let transactionId = '';
    const actual = observation ?? new SyncWriteObservation();
    try {
      await this.requireBackupSettled();
      const storedState = await this.credentials.loadSerializedState();
      const config = validateStoredWebDavConfig(storedState.config);
      this.assertAdmission(admitted);
      transactionId = 'webdav-' + util.generateRandomUUID(true).replace(/-/g, '').toLowerCase();
      actual.operationId = transactionId;
      const publication: WebDavRestoreAnchor = { operationId: transactionId,
        checksum: await this.credentials.backupConfigurationChecksum(config) };
      this.assertAdmission(admitted);
      const started = await this.startTransaction('backup', config, admitted, transactionId);
      assertWebDavTransactionIdentity(transactionId, started.transactionId, '创建 WebDAV 备份');
      const completed = await this.driveTransaction(started, actual, admitted, config, publication);
      if (completed.status !== 'completed' || completed.phase !== 'backupCompleted') {
        throw new Error('WebDAV 备份未完成');
      }
      if (actual.write.dispatchedCount > 0) actual.write.confirmed();
      actual.uploadQualified = true; actual.completed = true;
      await this.credentials.clearBackupJournal(transactionId);
      return {
        ok: true,
        size: completed.contentBytes ?? 0,
        path: completed.remotePath,
      };
    } catch (error) {
      if (error instanceof WebDavPutUndispatchedError) {
        return { ok: false, error: syncFailureMessage(error) };
      }
      // This qualification comes from the real HTTP dispatch counter, not
      // the kind/message of the error. Never discard a maybe-sent publisher.
      const undispatched = actual.write.dispatchedCount === 0;
      const aborted = await this.abortBestEffort(transactionId, undispatched);
      if (undispatched && transactionId.length > 0 && aborted) {
        try { await this.credentials.clearBackupJournal(transactionId); }
        catch (clearError) {
          hilog.warn(0x5244, 'Reader', 'Failed to clear WebDAV backup journal: %{private}s', syncFailureMessage(clearError));
        }
      }
      return { ok: false, error: syncFailureMessage(error) };
    }
  }

  /** Exact publication query. A matching GET qualifies the upload only.
   * Credentials replaced by a confirmed save can retire the original local anchor. */
  async reconcileBackupReceipt(allowRemote: boolean = true): Promise<SyncBackupReceipt | undefined> {
    this.assertOwner();
    const journal = await this.credentials.loadBackupJournal();
    this.assertOwner();
    if (journal === undefined) return undefined;
    const current = await this.credentials.loadSerializedState();
    this.assertOwner();
    if (!await this.matchesBackupConfig(journal, current)) {
      this.assertOwner();
      await this.abandonBackupJournal(journal.operationId);
      return undefined;
    }
    return (await this.queryBackupReceipt(journal, allowRemote)).receipt;
  }

  /** Explicit user termination. The exact upload must still qualify; this
   * records skipped cleanup locally and never sends remote PUT or DELETE. */
  async skipBackupRetention(operationId: string, admitted?: () => boolean): Promise<SyncBackupReceipt> {
    this.assertAdmission(admitted);
    const journal = await this.credentials.loadBackupJournal();
    this.assertAdmission(admitted);
    if (journal === undefined || journal.operationId !== operationId) throw new Error('本次备份记录已变化');
    const checked = await this.queryBackupReceipt(journal, true, admitted);
    this.assertAdmission(admitted);
    if (!checked.receipt.uploadQualified || !checked.receipt.durable) throw new Error('本次上传尚未核实，不能结束清理');
    if (checked.receipt.retentionCompleted || checked.receipt.retentionSkipped) return checked.receipt;
    const request: JsonObject = { transactionId: operationId };
    if (checked.response !== undefined) request['response'] = checked.response;
    const result = await this.runtimeOwner.request('sync.webdav.backup.retention.skip', request);
    this.assertAdmission(admitted);
    const receipt = decodeWebDavBackupReceipt(result.data, journal);
    if (!receipt.retentionCompleted && !receipt.retentionSkipped) throw new Error('结束清理尚未获得本地回执');
    return receipt;
  }

  private async queryBackupReceipt(journal: WebDavBackupJournal, allowRemote: boolean,
    admitted?: () => boolean): Promise<SyncBackupQuery> {
    this.assertAdmission(admitted);
    const queried = await this.runtimeOwner.request('sync.webdav.backup.receipt.query', { transactionId: journal.operationId });
    this.assertAdmission(admitted);
    let receipt = decodeWebDavBackupReceipt(queried.data, journal);
    const requestValue = queried.data['request'];
    if (allowRemote && journal.phase !== 'prepared' && !receipt.uploadQualified && requestValue !== undefined) {
      const request = requireSyncJsonObject(requestValue, '备份核对请求');
      if (request['method'] !== 'GET' || typeof request['url'] !== 'string') throw new Error('备份核对必须是原路径只读请求');
      const current = await this.credentials.loadSerializedState(); this.assertAdmission(admitted);
      if (current.config === null || !await this.matchesBackupConfig(journal, current)) {
        throw new Error('原备份凭据已变化，不能核对远端');
      }
      this.assertAdmission(admitted);
      const configured = url.URL.parseURL(current.config.url), target = url.URL.parseURL(request['url'] as string);
      const configuredPath = safeDecodePathname(configured.pathname);
      const targetPath = safeDecodePathname(target.pathname);
      if (target.protocol !== 'https:' || target.origin !== configured.origin ||
        configuredPath === undefined || targetPath === undefined ||
        !targetPath.startsWith(configuredPath.replace(/\/$/, '') + '/')) throw new Error('备份核对地址不属于原安全配置');
      const headers = request['headers'] === undefined ? {} : requireSyncJsonObject(request['headers'], '备份核对请求头');
      const authorization = buildWebDavAuthorization(current.config); if (authorization !== undefined) headers['Authorization'] = authorization;
      const response = await this.executeWebDavJson(current.config, request, headers, admitted);
      this.assertAdmission(admitted);
      if (response['status'] === 401 || response['status'] === 403) throw new Error(WEBDAV_AUTH_FAILED);
      const checked = await this.runtimeOwner.request('sync.webdav.backup.receipt.query', { transactionId: journal.operationId, response });
      this.assertAdmission(admitted); receipt = decodeWebDavBackupReceipt(checked.data, journal);
      return { receipt, response };
    }
    return { receipt };
  }

  private async matchesBackupConfig(journal: WebDavBackupJournal, current: StoredWebDavState): Promise<boolean> {
    if (current.config === null) return false;
    return journal.checksum !== undefined ?
      await this.credentials.backupConfigurationChecksum(current.config) === journal.checksum :
      current.saveOperationId === journal.configSaveOperationId;
  }

  private async abandonBackupJournal(operationId: string): Promise<void> {
    // Closing the local transaction leaves the durable Core fact and any
    // already dispatched remote request untouched.
    this.assertOwner();
    await this.abortBestEffort(operationId);
    this.assertOwner();
    await this.credentials.clearBackupJournal(operationId);
    this.assertOwner();
  }

  private async requireBackupSettled(): Promise<void> {
    await this.credentials.requireConfigSettled();
    const receipt = await this.reconcileBackupReceipt(false);
    if (receipt === undefined) return;
    if (receipt.undispatched) {
      if (!await this.abortBestEffort(receipt.operationId, true)) throw new Error('上一次未发送备份仍在清理');
      this.assertOwner(); await this.credentials.clearBackupJournal(receipt.operationId); this.assertOwner(); return;
    }
    if (!receipt.retentionCompleted && !receipt.retentionSkipped) throw new Error('上一次备份发布或保留清理尚未核定，不重传');
    await this.credentials.clearBackupJournal(receipt.operationId); this.assertOwner();
  }

  async restoreLatest(observation?: SyncWriteObservation, admitted?: () => boolean): Promise<SyncRestoreResult> {
    this.assertAdmission(admitted);
    await this.requireRestoreSettled();
    // A conflict result intentionally leaves the Core transaction alive while
    // the user decides. If the user asks for the latest backup again before
    // resolving that conflict, close the old transaction first; merely
    // dropping the local id would strand its credentials/candidate snapshot
    // until the Core TTL and eventually consume the active-transaction quota.
    const stalePendingTransactionId = this.pendingRestoreTransactionId;
    const staleAborted = await this.abortBestEffort(stalePendingTransactionId);
    if (stalePendingTransactionId.length > 0 && !staleAborted) {
      // Do not start a second restore while the old conflict transaction is
      // still potentially holding credentials and a candidate snapshot. The
      // user can retry once the transient abort/Host failure has cleared.
      return { ok: false, error: '上一次恢复冲突仍在清理，请稍后重试' };
    }
    this.clearPendingRestore();
    let transactionId = '';
    try {
      const configState = await this.credentials.loadSerializedState();
      const config = validateStoredWebDavConfig(configState.config);
      this.assertAdmission(admitted);
      const started = await this.startTransaction('restore', config, admitted);
      transactionId = started.transactionId;
      const outcome = await this.driveTransaction(started, observation, admitted, config);
      if (outcome.status === 'conflict') {
        const conflict = decodeWebDavConflict(outcome);
        this.pendingRestoreTransactionId = outcome.transactionId;
        this.pendingRestoreConfig = configState;
        this.ensurePendingRestoreResetRegistration();
        return { ok: false, conflict, path: conflict.remotePath };
      }
      if (outcome.status !== 'completed' || outcome.phase !== 'restoreCompleted') {
        throw new Error('WebDAV 恢复未完成');
      }
      return { ok: true, applied: false, path: outcome.remotePath };
    } catch (error) {
      if (observation === undefined || observation.write.dispatchedCount === 0) await this.abortBestEffort(transactionId);
      return { ok: false, applied: observation?.coreApplied, error: syncFailureMessage(error) };
    }
  }

  async resolveRestore(overwriteLocal: boolean, expectedTransactionId: string, observation?: SyncWriteObservation,
    admitted?: () => boolean): Promise<SyncRestoreResult> {
    await this.credentials.requireConfigSettled();
    this.assertAdmission(admitted);
    const transactionId = this.pendingRestoreTransactionId;
    if (transactionId.length === 0 || transactionId !== expectedTransactionId) {
      return { ok: false, error: '没有待处理的恢复冲突' };
    }
    try {
      if (overwriteLocal) {
        const current = await this.credentials.loadSerializedState();
        this.assertAdmission(admitted);
        if (!this.matchesPendingRestoreConfig(current)) {
          this.pendingRestoreConfig = undefined;
          if (await this.abortBestEffort(transactionId)) this.clearPendingRestore();
          return { ok: false, conflictInvalidated: true, error: WEBDAV_PROVIDER_CHANGED };
        }
      }
      const event = await this.runtimeOwner.request('sync.webdav.transaction.resolve', {
        transactionId,
        choice: overwriteLocal ? 'overwriteLocal' : 'cancel',
      });
      const resolved = decodeWebDavTransaction(event.data, this.hostConfiguration);
      assertWebDavTransactionIdentity(transactionId, resolved.transactionId,
        'sync.webdav.transaction.resolve');
      const outcome = await this.driveTransaction(resolved, observation, admitted,
        this.pendingRestoreConfig?.config ?? undefined);
      if (outcome.status !== 'completed') {
        throw new Error('WebDAV 恢复未能结束');
      }
      this.clearPendingRestore();
      return {
        ok: true,
        applied: overwriteLocal,
        cancelled: !overwriteLocal,
        path: outcome.remotePath,
      };
    } catch (error) {
      // Keep the ID when abort itself failed: a transient resolve/Host error
      // must remain retryable instead of silently orphaning the Core row.
      const dispatched = (observation?.write.dispatchedCount ?? 0) > 0;
      const aborted = !dispatched && await this.abortBestEffort(transactionId);
      if (aborted) {
        this.clearPendingRestore();
      }
      return { ok: false, applied: observation?.coreApplied, conflictInvalidated: dispatched || aborted,
        error: syncFailureMessage(error) };
    }
  }

  private matchesPendingRestoreConfig(current: StoredWebDavState): boolean {
    const original = this.pendingRestoreConfig;
    const left = original?.config;
    const right = current.config;
    return original !== undefined && original.saveOperationId === current.saveOperationId && left != null && right !== null &&
      sameWebDavConfig(left, right);
  }

  private ensurePendingRestoreResetRegistration(): void {
    if (this.disposePendingRestoreReset !== undefined) return;
    this.disposePendingRestoreReset = registerLibraryActivationCacheReset((): void => {
      this.clearPendingRestore();
    }, this.runtimeOwner);
  }

  private clearPendingRestore(): void {
    this.disposePendingRestoreReset?.();
    this.disposePendingRestoreReset = undefined;
    this.pendingRestoreTransactionId = '';
    this.pendingRestoreConfig = undefined;
  }

  private async startTransaction(operation: 'backup' | 'restore', config: StoredWebDavConfig,
    admitted?: () => boolean, publisherOperationId?: string): Promise<CoreWebDavTransaction> {
    this.assertOwner();
    await ReaderThemeHost.prepareUserChange();
    this.assertOwner();
    await this.requireRestoreSettled();
    await this.credentials.requireConfigSettled();
    // Backup already admitted old receipts and flushed its new prepared identity.
    if (publisherOperationId === undefined) await this.requireBackupSettled();
    const params: JsonObject = {
      operation, baseUrl: config.url, directory: config.directory, maxBackups: 5,
      hostConfig: this.hostConfiguration.encode(await this.hostConfiguration.capture()),
      systemScheme: ReaderThemeHost.observedSystemScheme(), encryptionKey: config.backupPassword,
    };
    if (publisherOperationId !== undefined) params['operationId'] = publisherOperationId;
    const authorization = buildWebDavAuthorization(config);
    if (authorization !== undefined) params['auth'] = authorization;
    this.assertAdmission(admitted);
    const event = await this.runtimeOwner.request('sync.webdav.transaction.start', params);
    return decodeWebDavTransaction(event.data, this.hostConfiguration);
  }

  private async executeWebDavJson(
    config: StoredWebDavConfig,
    request: JsonObject,
    headers: JsonObject,
    admitted?: () => boolean,
  ): Promise<JsonObject> {
    const outgoing: JsonObject = {};
    for (const key of Object.keys(request)) outgoing[key] = request[key];
    if (typeof outgoing['method'] === 'string' &&
      ['MKCOL', 'PROPFIND'].includes((outgoing['method'] as string).toUpperCase()) &&
      typeof outgoing['url'] === 'string') {
      const targetUrl = outgoing['url'] as string;
      if (targetUrl.length > 0 && !targetUrl.endsWith('/') && !targetUrl.includes('?') && !targetUrl.includes('#')) {
        outgoing['url'] = `${targetUrl}/`;
      }
    }
    outgoing['headers'] = headers;
    const resp = await HttpExecuteHost.instance.executeWebDav(
      config.url,
      outgoing,
      16 * 1024 * 1024,
      admitted === undefined ? undefined : (): boolean => !admitted(),
      config.allowInsecureTls === true,
    );
    return buildResponse(
      { status: resp.status, headers: resp.headers, rawHeaders: resp.headers, bytes: resp.bytes },
      resp.finalUrl,
      [],
      [],
      null,
      undefined,
    );
  }

  private async driveTransaction(initial: CoreWebDavTransaction, observation?: SyncWriteObservation,
    admitted?: () => boolean, config?: StoredWebDavConfig, publication?: WebDavRestoreAnchor): Promise<CoreWebDavTransaction> {
    let activeConfig = config;
    let current = initial;
    for (let step = 0; step < MAX_TRANSACTION_STEPS; step += 1) {
      this.assertAdmission(admitted);
      if (current.status === 'completed' || current.status === 'conflict') {
        return current;
      }
      if (current.status === 'hostRequired') {
        if (current.requests.length === 0) {
          throw new Error('WebDAV 同步缺少网络请求参数');
        }
        const responses: JsonObject[] = [];
        for (let index = 0; index < current.requests.length; index += 1) {
          // Core owns WebDAV verbs and payloads; Host pins every hop to the
          // configured HTTPS origin so backup bytes cannot follow a downgrade
          // or cross-origin redirect.
          this.assertAdmission(admitted);
          const request = current.requests[index];
          const method = request['method'];
          if (typeof method === 'string' && method.toUpperCase() === 'DELETE') {
            if (activeConfig === undefined) {
              const state = await this.credentials.loadSerializedState();
              this.assertAdmission(admitted);
              activeConfig = validateStoredWebDavConfig(state.config);
            }
            if (!this.isOwnedRetentionDelete(current, request, activeConfig)) {
              // A matching filename does not establish ownership. Preserve the
              // verified publication and let the user finish through retention.skip.
              const receipt = await this.reconcileBackupReceipt(false);
              this.assertAdmission(admitted);
              if (receipt?.operationId === current.transactionId && receipt.uploadQualified && observation !== undefined) {
                observation.uploadQualified = true;
                if (observation.write.dispatchedCount > 0) observation.write.confirmed();
              }
              throw new Error(WEBDAV_RETENTION_UNOWNED);
            }
          }
          const mutable = typeof method === 'string' && !['GET', 'HEAD', 'OPTIONS', 'PROPFIND'].includes(method.toUpperCase());
          const uploads = current.phase === 'backupUpload' && method === 'PUT';
          if (uploads) {
            if (publication === undefined || publication.operationId !== current.transactionId) throw new Error('备份发布记录已变化');
            await this.credentials.saveBackupJournal(publication);
            this.assertAdmission(admitted);
          }
          if (mutable && (current.phase !== 'backupUpload' || uploads) &&
            observation !== undefined && observation.write.dispatchedCount === 0) {
            observation.write.dispatched();
          }
          const headers = request['headers'] === undefined ? {} : requireSyncJsonObject(request['headers'], 'WebDAV 请求头');
          if (uploads) headers['If-None-Match'] = '*';
          if (activeConfig === undefined) {
            const state = await this.credentials.loadSerializedState();
            this.assertAdmission(admitted);
            activeConfig = validateStoredWebDavConfig(state.config);
          }
          const response = await this.executeWebDavJson(activeConfig, request, headers, admitted);
          this.assertAdmission(admitted);
          if (response['status'] === 401 || response['status'] === 403) throw new Error(WEBDAV_AUTH_FAILED);
          const responseStatus = typeof response['status'] === 'number' ? response['status'] as number : 0;
          if (typeof method === 'string' && method.toUpperCase() === 'MKCOL' &&
            ![200, 201, 204, 405].includes(responseStatus)) {
            if (isWebDavStorageLimitStatus(responseStatus)) throw new Error(WEBDAV_INSUFFICIENT_STORAGE);
            throw new Error(`WebDAV 目录创建失败 (HTTP ${String(response['status'])})`);
          }
          if (uploads && publication !== undefined) {
            const checked = await this.queryBackupReceipt(publication, true, admitted);
            if (!checked.receipt.uploadQualified || !checked.receipt.durable) {
              const storageRejected = isWebDavStorageLimitStatus(responseStatus);
              if (responseStatus >= 400 && checked.response?.['status'] === 404 && !checked.receipt.uploadQualified) {
                const aborted = await this.abortBestEffort(current.transactionId, true);
                const msg = storageRejected ? WEBDAV_INSUFFICIENT_STORAGE : `WebDAV 上传失败 (HTTP ${responseStatus})`;
                if (aborted) {
                  await this.credentials.clearBackupJournal(current.transactionId);
                  observation?.write.rejectedBeforeExecution();
                  throw new WebDavPutUndispatchedError(msg);
                }
                throw new Error(msg);
              }
              if (storageRejected) throw new Error(WEBDAV_INSUFFICIENT_STORAGE);
              throw new Error(WEBDAV_READBACK_FAILED);
            }
          }
          if (mutable && observation !== undefined && typeof response['status'] === 'number' &&
            (response['status'] as number) >= 200 && (response['status'] as number) < 300) observation.remoteConfirmedCount += 1;
          this.assertOwner();
          responses.push(response);
        }
        const event = await this.runtimeOwner.request('sync.webdav.transaction.advance', {
          transactionId: current.transactionId,
          responses,
        });
        const advanced = decodeWebDavTransaction(event.data, this.hostConfiguration);
        assertWebDavTransactionIdentity(current.transactionId, advanced.transactionId,
          'sync.webdav.transaction.advance');
        current = advanced;
        continue;
      }
      if (current.status === 'applyRequired') return this.applyRestore(current, observation, admitted);
      throw new Error(`WebDAV 同步状态异常: ${current.status}`);
    }
    throw new Error(`WebDAV 同步步骤超过 ${MAX_TRANSACTION_STEPS} 步上限`);
  }

  private applyRestore(transaction: CoreWebDavTransaction, observation?: SyncWriteObservation,
    admitted?: () => boolean): Promise<CoreWebDavTransaction> {
    // The recovery barrier must not read a missing receipt while this apply
    // still owns the two-field anchor and has not reached Core.
    const prior = SyncGateway.restoreRecoveries.get(this.runtimeOwner) ?? Promise.resolve(false);
    const apply = prior.then((): Promise<CoreWebDavTransaction> => this.applyRestoreTransaction(transaction, observation, admitted));
    this.trackRestore(apply.then((): boolean => true));
    return apply;
  }

  private async applyRestoreTransaction(transaction: CoreWebDavTransaction, observation?: SyncWriteObservation,
    admitted?: () => boolean): Promise<CoreWebDavTransaction> {
    const descriptor = transaction.storageApply;
    if (descriptor === undefined) throw new Error('WebDAV 恢复缺少数据描述');
    const host = transaction.hostConfig === undefined ? undefined : this.hostConfiguration.decode(transaction.hostConfig);
    const expected = requireSyncJsonObject(descriptor['manifest'], 'WebDAV restore manifest');
    const checksum = expected['checksum'];
    if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) throw new Error('备份恢复校验值无效');
    const anchor: WebDavRestoreAnchor = { operationId: transaction.transactionId, checksum };
    this.assertAdmission(admitted);
    await this.credentials.saveRestoreJournal(anchor);
    try {
      this.assertAdmission(admitted);
      observation?.write.dispatched();
      const result = await this.runtimeOwner.request('runtime.storage.apply', descriptor);
      this.assertOwner();
      await this.runtimeOwner.request('runtime.storage.flush');
      const manifest = requireSyncJsonObject(result.data['manifest'], 'runtime.storage.apply manifest');
      const applied = manifest['checksum'];
      if (typeof applied !== 'string' || !/^[0-9a-f]{64}$/.test(applied)) throw new Error('备份恢复结果校验值无效');
      if (observation !== undefined) { observation.coreApplied = true; observation.write.confirmed(); }
      // The receipt binds the admitted checksum when Core rebases onto newer progress.
      const completed = await this.completeRestore(anchor, host, observation);
      await this.credentials.clearRestoreJournal(anchor.operationId);
      if (observation !== undefined) observation.completed = true;
      return completed;
    } catch (error) {
      // Query Core's receipt after any ambiguous write response.
      if (!await this.recoverRestoreJournal(observation)) throw error;
      return { transactionId: transaction.transactionId, status: 'completed', phase: 'restoreCompleted',
        requests: [], backupId: transaction.backupId, remotePath: transaction.remotePath,
        contentBytes: transaction.contentBytes, deletedCount: transaction.deletedCount };
    }
  }

  private isOwner(): boolean { return ReaderRuntimeOwner.isCurrent(this.runtimeOwner); }

  private assertOwner(): void {
    if (!this.isOwner()) throw new Error('WebDAV runtime owner retired');
  }

  private assertAdmission(admitted?: () => boolean): void {
    this.assertOwner();
    if (admitted !== undefined && !admitted()) throw new Error('WebDAV route retired before dispatch');
  }

  private async requireRestoreSettled(): Promise<void> {
    const journal = await this.credentials.loadRestoreJournal();
    this.assertOwner();
    if (journal !== undefined) throw new Error(WEBDAV_RESTORE_PENDING);
  }

  private async abortBestEffort(transactionId: string, publisherUndispatched: boolean = false): Promise<boolean> {
    if (transactionId.length === 0) {
      return true;
    }
    try {
      await this.runtimeOwner.request('sync.webdav.transaction.abort', publisherUndispatched ? { transactionId, publisherUndispatched: true } : { transactionId });
      return true;
    } catch (error) {
      // Core removes a transaction atomically on completion/abort. If the
      // Host loses that acknowledgement, a follow-up abort returns this
      // deterministic INVALID_PARAMS error; treating it as success keeps a
      // stale restore id from becoming a permanent retry trap while still
      // preserving transient transport failures for a later retry.
      return isAlreadyClosedWebDavTransactionError(error);
    }
  }

  private async resolveConnectionConfig(
    urlValue: string,
    userValue: string,
    passValue: string,
    directoryValue: string,
    allowInsecureTls?: boolean,
  ): Promise<StoredWebDavConfig> {
    let existing: StoredWebDavConfig | null = null;
    try {
      existing = await this.credentials.loadSerialized();
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'WebDAV existing config unreadable before test, proceeding without secret reuse: %{private}s', syncFailureMessage(error));
    }
    const normalizedUrl = requireWebDavBaseUrl(urlValue);
    const user = userValue.trim();
    const config: StoredWebDavConfig = {
      url: normalizedUrl,
      user,
      password: reuseWebDavSecret(passValue, existing, normalizedUrl, user, false),
      backupPassword: existing?.backupPassword ?? 'connection-test-only',
      directory: requireWebDavDirectory(directoryValue),
    };
    if (allowInsecureTls === true ||
      (allowInsecureTls === undefined && existing?.url === normalizedUrl && existing.allowInsecureTls === true)) {
      config.allowInsecureTls = true;
    }
    requireWebDavCredentialPair(config);
    return config;
  }

  private isOwnedRetentionDelete(transaction: CoreWebDavTransaction, request: JsonObject,
    config: StoredWebDavConfig): boolean {
    if (transaction.phase !== 'backupRetentionDelete') return false;
    const rawTarget = request['url'];
    if (typeof rawTarget !== 'string' || rawTarget.length === 0) return false;
    let target: url.URL;
    let collection: url.URL;
    try {
      const dir = config.directory === '/' ? '' : config.directory.replace(/\/+$/, '');
      collection = url.URL.parseURL(`${config.url}${dir}/`);
      target = url.URL.parseURL(rawTarget);
    } catch (_) {
      return false;
    }
    const decodedCollectionPath = safeDecodePathname(collection.pathname);
    const decodedTargetPath = safeDecodePathname(target.pathname);
    if (target.protocol !== collection.protocol || target.host !== collection.host ||
      decodedCollectionPath === undefined || decodedTargetPath === undefined ||
      !decodedTargetPath.startsWith(decodedCollectionPath) || target.search.length > 0 || target.hash.length > 0) {
      return false;
    }
    const fileName = decodedTargetPath.slice(decodedCollectionPath.length);
    if (!/^reader-storage-[A-Za-z0-9._-]+\.reader-backup\.json$/.test(fileName)) return false;
    if (transaction.backupId !== undefined && fileName === `${transaction.backupId}.reader-backup.json`) return false;
    if (transaction.remotePath !== undefined) {
      try {
        const decodedRemotePath = safeDecodePathname(url.URL.parseURL(transaction.remotePath, collection.toString()).pathname);
        if (decodedRemotePath === undefined || decodedRemotePath === decodedTargetPath) return false;
      } catch (_) {
        return false;
      }
    }
    return true;
  }
}

class WebDavPutUndispatchedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebDavPutUndispatchedError';
  }
}
