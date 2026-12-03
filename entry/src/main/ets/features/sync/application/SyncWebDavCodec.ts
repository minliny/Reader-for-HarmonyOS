import type { JsonObject } from '@reader/core-harmony';
import util from '@ohos.util';
import url from '@ohos.url';
import type { SyncHostConfigurationGateway } from './SyncHostConfiguration';
import type { SyncPresentationFacts } from './SyncOperationProjection';
import type { WebDavArchiveRow, WebDavLibraryBackup } from './WebDavLibraryBackup';
import type { WebDavAutoBackupFrequency } from './WebDavAutoBackupPolicy';
import type {
  StoredWebDavConfig,
  StoredWebDavState,
  WebDavBackupJournal,
  WebDavConfigIntent,
} from './WebDavCredentialStore';

export const DEFAULT_WEBDAV_DIRECTORY: string = '/ReaderBackup/ReaderHarmony';
export const MAX_TRANSACTION_STEPS: number = 12;
export const MAX_TRANSACTION_REQUESTS: number = 100;
export const MAX_WEBDAV_DIRECTORY_LENGTH: number = 4096;
export const WEBDAV_AUTH_FAILED: string = 'WebDAV 认证失败或已过期，请更新账号与密码';
export const WEBDAV_READBACK_FAILED: string = '上传结果尚待核对，请核对本次备份';
export const WEBDAV_RETENTION_UNOWNED: string = '旧备份归属未核实，已保留远端历史';
export const WEBDAV_PROVIDER_CHANGED: string = 'WebDAV 配置已变化，请重新选择恢复备份';
export const WEBDAV_NOT_CONFIGURED: string = '请先安全保存 WebDAV 配置';
export const WEBDAV_EMPTY: string = '此 WebDAV 目录暂无 Reader 配置备份';
export const WEBDAV_INVALID_BACKUP: string = '此 WebDAV 配置备份损坏、超限或加密密码不正确';
export const WEBDAV_RESTORE_PENDING: string = '上一次恢复仍待核对，请完成已有恢复后再执行新操作';
export const WEBDAV_CANCELLED: string = '已取消 WebDAV 操作';
export const WEBDAV_FAILURE: string = '操作未完成，请核对当前配置或已有恢复记录';

export interface WebDavHttpEventError {
  code?: string;
  message?: string;
}

export interface WebDavHttpEventPayload {
  error?: WebDavHttpEventError;
}

export interface WebDavHttpEventEnvelope {
  event?: WebDavHttpEventPayload;
}

export interface WebDavErrorWithCode {
  code?: number | string;
}

export interface WebDavMetaDocument {
  format?: string;
  version?: number;
  libraryId?: string;
  writerInstanceId?: string;
  createdAt?: number;
  packageSha256?: string;
  includeOriginals?: boolean;
  includedBooks?: string[];
  content?: string;
}

export interface WebDavInspectLocalOriginal {
  sha256?: unknown;
  byteLength?: unknown;
  sourceFormat?: unknown;
}

export interface WebDavInspectLocalOriginalEntry {
  original?: WebDavInspectLocalOriginal | null;
}

export interface SyncHistoryEntry {
  timestamp: string;
  destination: string;
  size: number;
  ok: boolean;
}

export interface SyncRestoreConflict {
  transactionId: string;
  backupId: string;
  remotePath: string;
  localChecksum: string;
  remoteChecksum: string;
  localExportedAt: number;
  remoteExportedAt: number;
}

export interface SyncBackupReceipt {
  operationId: string;
  receiptState: string;
  uploadQualified: boolean;
  retentionCompleted: boolean;
  retentionSkipped: boolean;
  undispatched: boolean;
  durable: boolean;
  remotePath?: string;
  contentBytes?: number;
}

export interface SyncBackupQuery {
  receipt: SyncBackupReceipt;
  response?: JsonObject;
}

export interface SyncSnapshot {
  /** Actual committed save ID read from the same secure envelope. */
  configSaveOperationId?: string;
  /** Original unresolved identity overrides all historical envelope receipts. */
  configSaveIntent?: WebDavConfigIntent;
  configSaveHeadMatchesOriginal?: boolean;
  canContinueConfigSave?: boolean;
  configSavePayloadAvailable?: boolean;
  backupReceipt?: SyncBackupReceipt;
  restoreRecoveryOperationId?: string;
  webdavUrl: string;
  webdavUser: string;
  /** Persisted secrets are never emitted back into ArkUI state. */
  webdavPass: string;
  backupPass: string;
  webdavPath: string;
  saveLocation: string;
  backupFrequency: string;
  backupScope: string;
  history: SyncHistoryEntry[];
  statusMessage: string;
  restoreConflict?: SyncRestoreConflict;
  /** Separate read lifecycle and durable mutation receipt; never contains secrets. */
  facts?: SyncPresentationFacts;
}

export interface SyncTestResult {
  ok: boolean;
  error?: string;
  note?: string;
}

export interface SyncSaveResult {
  ok: boolean;
  error?: string;
  snapshot?: SyncSnapshot;
}

export interface SyncBackupResult {
  ok: boolean;
  size?: number;
  path?: string;
  error?: string;
}

export interface SyncRestoreResult {
  ok: boolean;
  applied?: boolean;
  cancelled?: boolean;
  conflictInvalidated?: boolean;
  conflict?: SyncRestoreConflict;
  path?: string;
  error?: string;
}

export type SyncRecoveryOutcomeState =
  'cancelled' | 'passphraseRequired' | 'preview' | 'exported' | 'restored' | 'rolledBack' |
  'interrupted' | 'rejected' | 'failed' | 'tooLarge';

export type SyncLibraryBackupState = SyncRecoveryOutcomeState | 'notConfigured' | 'authentication' |
  'readOnly' | 'empty' | 'missingDirectory' | 'tooLarge' | 'providerChanged' | 'conflict' | 'unconfirmed' | 'cleanupPending' |
  'listed' | 'retirementPending' | 'retirementCompleted' | 'retirementAbandoned' | 'retirementPaused' |
  'deletionUnavailable' | 'cleanupFailed' | 'replacementUnverified' | 'replacementMissingOriginals';

export interface SyncCapturedBook {
  sha256: string;
  byteLength: number;
  sourceFormat: string;
  path: string;
}

export interface SyncMetadataCapture {
  kind: 'captured';
  packageSha256: string;
  content: string;
  books: SyncCapturedBook[];
  libraryId?: string;
  createdAt?: number;
}

export interface SyncLibraryBackupResult {
  state: SyncLibraryBackupState;
  included?: number;
  missing?: number;
  archives?: SyncLibraryArchiveRow[];
}

export type SyncLibraryCaptureOutcome = SyncMetadataCapture | SyncLibraryBackupResult;

export interface SyncLibraryRecoveryAdapter {
  captureForWebDav: (
    password: string,
    includeOriginals: boolean,
    current: () => boolean,
  ) => Promise<SyncLibraryCaptureOutcome>;
  stageWebDavBackup: (
    password: string,
    content: string,
    packageSha256: string,
    availableOriginals: Map<string, string>,
    current: () => boolean,
  ) => Promise<SyncLibraryBackupResult>;
  clearPreview: () => void;
  applyPackage: (
    password: string,
    beforeWrite: () => Promise<void>,
  ) => Promise<SyncLibraryBackupResult>;
}

export interface SyncLibraryArchiveRow extends WebDavArchiveRow {
  providerIdentity: string;
}

export interface SyncLibraryRemovalStatus {
  receipt: string;
  phase: 'manifest' | 'waiting' | 'parts';
  waitMinutes: number;
}

export interface SyncLibraryBackupConfiguration {
  url: string;
  user: string;
  directory: string;
  allowInsecureTls: boolean;
  autoBackupFrequency: WebDavAutoBackupFrequency;
  includeOriginals: boolean;
  configured: boolean;
  backupPasswordMissing?: boolean;
  providerIdentity?: string;
  pendingPublication: boolean;
  publicationUnavailable?: boolean;
  cleanupReceipt?: string;
  pendingConfigId?: string;
  configNeedsOriginal?: boolean;
  removal?: SyncLibraryRemovalStatus;
  retirementUnavailable?: boolean;
}

export type SyncLibrarySweepStatus = 'done' | 'pending' | 'cancelled';

export interface SyncLibraryProvider {
  config: StoredWebDavConfig;
  identity: string;
  assertCurrent: () => Promise<void>;
  transport: WebDavLibraryBackup;
}

export class SyncLibraryProviderChanged extends Error {}

export interface CoreWebDavTransaction {
  transactionId: string;
  status: string;
  phase: string;
  requests: JsonObject[];
  storageApply?: JsonObject;
  hostConfig?: JsonObject;
  conflict?: JsonObject;
  backupId?: string;
  remotePath?: string;
  contentBytes?: number;
  deletedCount?: number;
}

export const DEFAULT_SYNC_SNAPSHOT: SyncSnapshot = {
  webdavUrl: '',
  webdavUser: '',
  webdavPass: '',
  backupPass: '',
  webdavPath: DEFAULT_WEBDAV_DIRECTORY,
  saveLocation: 'WebDAV',
  backupFrequency: '手动',
  backupScope: '配置数据（不含离线书籍和正文，AES 加密）',
  history: [],
  statusMessage: '',
};

/** Project only finite messages. Raw native and HTTP errors can contain secrets. */
export function syncFailureMessage(error: unknown): string {
  if (error instanceof Error && [
    WEBDAV_AUTH_FAILED, WEBDAV_READBACK_FAILED, WEBDAV_RETENTION_UNOWNED, WEBDAV_PROVIDER_CHANGED, WEBDAV_NOT_CONFIGURED,
    WEBDAV_EMPTY, WEBDAV_INVALID_BACKUP, WEBDAV_RESTORE_PENDING, WEBDAV_CANCELLED,
    '请设置独立的备份加密密码', '安全配置中没有备份加密密码',
  ].includes(error.message)) return error.message;
  if (error === null || typeof error !== 'object') return WEBDAV_FAILURE;
  const event = (error as WebDavHttpEventEnvelope).event;
  const failure = event?.error;
  if (failure?.code === 'CANCELLED') return WEBDAV_CANCELLED;
  if (failure?.code === 'INVALID_PARAMS' &&
    failure.message === 'WebDAV directory contains no Reader storage backup') return WEBDAV_EMPTY;
  if (failure?.code === 'INVALID_PARAMS' && typeof failure.message === 'string' &&
    /^(WebDAV (backup |config backup |authenticated config |decrypted |restore body |config payload )|invalid WebDAV backup)/.test(failure.message)) {
    return WEBDAV_INVALID_BACKUP;
  }
  return WEBDAV_FAILURE;
}

export function libraryProviderIdentity(saved: StoredWebDavState): string | undefined {
  const id = saved.saveOperationId;
  return saved.config !== null && id !== undefined && /^[a-f0-9-]{36}$/.test(id) &&
    /^[a-f0-9]{64}$/.test(saved.savePayloadHash ?? '') ? id : undefined;
}

export function readWebDavErrorCode(error: unknown): number | string | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  return (error as WebDavErrorWithCode).code;
}

export function assertWebDavTransactionIdentity(expected: string, actual: string, operation: string): void {
  if (expected !== actual) {
    throw new Error(`${operation} 返回了不匹配的事务身份`);
  }
}

export function decodeWebDavBackupReceipt(data: JsonObject, journal: WebDavBackupJournal): SyncBackupReceipt {
  assertWebDavTransactionIdentity(journal.operationId, data['transactionId'] as string, '备份发布记录');
  const state = data['receiptState'];
  const uploaded = data['uploadQualified'];
  const completed = data['retentionCompleted'];
  const durable = data['durable'];
  const skipped = data['retentionSkipped'] ?? false;
  if (typeof state !== 'string' || !['missing', 'prepared', 'undispatched', 'uploadAcknowledged', 'retentionCompleted', 'retentionSkipped'].includes(state) ||
    typeof uploaded !== 'boolean' || typeof completed !== 'boolean' || typeof durable !== 'boolean' || completed && !uploaded ||
    typeof skipped !== 'boolean' || skipped && (!uploaded || completed) ||
    (state === 'retentionSkipped') !== skipped || state === 'undispatched' && (uploaded || completed || skipped)) {
    throw new Error('备份上传记录无效');
  }
  const undispatched = state === 'undispatched' || journal.phase === 'prepared' && !uploaded && !completed;
  const path = data['remotePath'];
  const bytes = data['contentBytes'];
  if (path !== undefined && (typeof path !== 'string' || path.length > 4096) ||
    bytes !== undefined && (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0)) {
    throw new Error('备份上传摘要无效');
  }
  return {
    operationId: journal.operationId,
    receiptState: state,
    uploadQualified: uploaded && durable,
    retentionCompleted: completed && durable,
    retentionSkipped: skipped && durable,
    durable,
    undispatched,
    remotePath: path as string | undefined,
    contentBytes: bytes as number | undefined,
  };
}

export function decodeWebDavTransaction(
  data: JsonObject,
  hostConfiguration: SyncHostConfigurationGateway,
): CoreWebDavTransaction {
  const transactionId = data['transactionId'];
  const status = data['status'];
  const phase = data['phase'];
  if (typeof transactionId !== 'string' || transactionId.length === 0 || transactionId.length > 128 ||
    transactionId.trim() !== transactionId || /[\u0000-\u001f\u007f]/.test(transactionId) ||
    typeof status !== 'string' || !['hostRequired', 'conflict', 'applyRequired', 'completed'].includes(status) ||
    typeof phase !== 'string' || phase.length === 0 || phase.length > 256 ||
    phase.trim() !== phase || /[\u0000-\u001f\u007f]/.test(phase)) {
    throw new Error('WebDAV 同步结果格式无效');
  }
  const requestsValue = data['requests'];
  const requests: JsonObject[] = [];
  if (requestsValue !== undefined) {
    if (!Array.isArray(requestsValue)) {
      throw new Error('WebDAV 同步请求列表格式无效');
    }
    if (requestsValue.length > MAX_TRANSACTION_REQUESTS) {
      throw new Error(`WebDAV 同步请求数超过 ${MAX_TRANSACTION_REQUESTS} 项限制`);
    }
    for (let index = 0; index < requestsValue.length; index += 1) {
      requests.push(requireSyncJsonObject(requestsValue[index], `WebDAV 网络请求[${index}]`));
    }
  }
  const transaction: CoreWebDavTransaction = { transactionId, status, phase, requests };
  const migrationReason = data['themeMigrationReason'];
  if (migrationReason !== undefined) {
    if (typeof migrationReason !== 'string' || migrationReason.length > 256 || /[\u0000-\u001f\u007f]/.test(migrationReason)) {
      throw new Error('主题迁移信息格式无效');
    }
    if (migrationReason.length > 0) AppStorage.setOrCreate('readerThemeRestoreFallback', migrationReason);
  }
  if (data['storageApply'] !== undefined) {
    transaction.storageApply = requireSyncJsonObject(data['storageApply'], 'WebDAV 存储数据');
  }
  if (data['hostConfig'] !== undefined) {
    if (status !== 'applyRequired' && !(status === 'completed' && phase === 'restoreReceiptPresent')) {
      throw new Error('未经手动确认不能应用本机配置');
    }
    transaction.hostConfig = requireSyncJsonObject(data['hostConfig'], 'WebDAV 本机配置');
    hostConfiguration.decode(transaction.hostConfig);
  }
  if (data['conflict'] !== undefined) {
    transaction.conflict = requireSyncJsonObject(data['conflict'], 'WebDAV 冲突信息');
  }
  const backupId = data['backupId'];
  if (backupId !== undefined) {
    if (typeof backupId !== 'string' || backupId.length === 0 ||
      backupId.length > 256 || backupId.trim() !== backupId ||
      /[\u0000-\u001f\u007f]/.test(backupId)) {
      throw new Error('WebDAV 备份标识无效');
    }
    transaction.backupId = backupId;
  }
  const remotePath = data['remotePath'];
  if (remotePath !== undefined) {
    if (typeof remotePath !== 'string' || remotePath.length === 0 ||
      remotePath.length > 4096 || remotePath.trim() !== remotePath ||
      /[\u0000-\u001f\u007f]/.test(remotePath)) {
      throw new Error('WebDAV 远端路径无效');
    }
    transaction.remotePath = remotePath;
  }
  if (data['contentBytes'] !== undefined) {
    if (typeof data['contentBytes'] !== 'number' || !Number.isSafeInteger(data['contentBytes']) ||
      data['contentBytes'] < 0) {
      throw new Error('WebDAV 备份大小无效');
    }
    transaction.contentBytes = data['contentBytes'] as number;
  }
  if (data['deletedCount'] !== undefined) {
    if (typeof data['deletedCount'] !== 'number' || !Number.isSafeInteger(data['deletedCount']) ||
      data['deletedCount'] < 0) {
      throw new Error('WebDAV 删除数量无效');
    }
    transaction.deletedCount = data['deletedCount'] as number;
  }
  return transaction;
}

export function decodeWebDavConflict(transaction: CoreWebDavTransaction): SyncRestoreConflict {
  const conflict = transaction.conflict;
  if (conflict === undefined) {
    throw new Error('WebDAV 冲突结果缺少摘要');
  }
  const backupId = conflict['backupId'];
  const remotePath = conflict['remotePath'];
  const localChecksum = conflict['localChecksum'];
  const remoteChecksum = conflict['remoteChecksum'];
  const localExportedAt = conflict['localExportedAt'];
  const remoteExportedAt = conflict['remoteExportedAt'];
  if (typeof backupId !== 'string' || typeof remotePath !== 'string' ||
    typeof localChecksum !== 'string' || typeof remoteChecksum !== 'string' ||
    typeof localExportedAt !== 'number' || typeof remoteExportedAt !== 'number') {
    throw new Error('WebDAV 冲突摘要无效');
  }
  return {
    transactionId: transaction.transactionId,
    backupId,
    remotePath,
    localChecksum,
    remoteChecksum,
    localExportedAt,
    remoteExportedAt,
  };
}

export function isAlreadyClosedWebDavTransactionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const event = (error as WebDavHttpEventEnvelope).event;
  if (typeof event !== 'object' || event === null) {
    return false;
  }
  const structured = event.error;
  if (typeof structured !== 'object' || structured === null) {
    return false;
  }
  const code = structured.code;
  const message = structured.message;
  return code === 'INVALID_PARAMS' && typeof message === 'string' &&
    message.includes('unknown or completed WebDAV transaction');
}

export function reuseWebDavSecret(
  entered: string,
  existing: StoredWebDavConfig | null,
  normalizedUrl: string,
  user: string,
  backup: boolean,
): string {
  if (entered.length > 0) {
    return entered;
  }
  if (existing !== null && existing.url === normalizedUrl && existing.user === user) {
    return backup ? existing.backupPassword : existing.password;
  }
  return '';
}

export function validateStoredWebDavConfig(config: StoredWebDavConfig | null): StoredWebDavConfig {
  if (config === null) {
    throw new Error(WEBDAV_NOT_CONFIGURED);
  }
  requireWebDavBaseUrl(config.url);
  requireWebDavDirectory(config.directory);
  requireWebDavCredentialPair(config);
  if (config.backupPassword.length === 0) {
    throw new Error('安全配置中没有备份加密密码');
  }
  return config;
}

export function buildWebDavAuthorization(config: StoredWebDavConfig): string | undefined {
  if (config.user.length === 0) {
    return undefined;
  }
  const bytes = new util.TextEncoder('utf-8').encodeInto(`${config.user}:${config.password}`);
  return 'Basic ' + new util.Base64Helper().encodeToStringSync(bytes);
}

export function requireWebDavCredentialPair(config: StoredWebDavConfig): void {
  if ((config.user.length === 0) !== (config.password.length === 0)) {
    throw new Error('WebDAV 账号和密码必须同时填写或同时留空');
  }
}

export function requireWebDavBaseUrl(value: string): string {
  const normalized = value.trim().replace(/\/+$/, '');
  let parsed: url.URL;
  try {
    parsed = url.URL.parseURL(normalized);
  } catch (_) {
    throw new Error('WebDAV 服务器地址无效');
  }
  // WebDAV credentials and encrypted snapshots cross this boundary. Keep
  // the product path HTTPS-only so an accidentally pasted `http://` URL
  // can never turn the following Basic Authorization header into cleartext
  // traffic. Generic source HTTP remains a separate, explicitly bounded
  // transport and does not weaken this credential-bearing surface.
  if (parsed.protocol !== 'https:' || parsed.hostname.length === 0 ||
    parsed.username.length > 0 || parsed.password.length > 0 || parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new Error('WebDAV 服务器地址必须是无凭据、query 和 fragment 的 HTTPS URL');
  }
  return normalized;
}

export function requireWebDavDirectory(value: string): string {
  let normalized = value.trim();
  if (normalized.length === 0) {
    normalized = DEFAULT_WEBDAV_DIRECTORY;
  }
  // Keep this Host-side admission in lockstep with Core's path validator.
  // Encoded dot segments are decoded by some WebDAV servers, so rejecting
  // only a literal `..` would leave a configuration that can escape its
  // intended collection (or fail later after being persisted).
  if (normalized.length > MAX_WEBDAV_DIRECTORY_LENGTH ||
    !normalized.startsWith('/') || normalized.includes('..') || normalized.includes('\\') ||
    normalized.indexOf('?') !== -1 || normalized.indexOf('#') !== -1 ||
    /[\u0000-\u001f\u007f]/.test(normalized) ||
    normalized.toLowerCase().includes('%2e')) {
    throw new Error('WebDAV 同步目录必须是无上级跳转的绝对路径');
  }
  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
}

export function requireSyncJsonObject(value: unknown, name: string): JsonObject {
  if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} 无效`);
  }
  return value as JsonObject;
}

export function copySyncSnapshot(snapshot: SyncSnapshot): SyncSnapshot {
  return {
    webdavUrl: snapshot.webdavUrl,
    webdavUser: snapshot.webdavUser,
    webdavPass: '',
    backupPass: '',
    webdavPath: snapshot.webdavPath,
    saveLocation: snapshot.saveLocation,
    backupFrequency: snapshot.backupFrequency,
    backupScope: snapshot.backupScope,
    history: snapshot.history.slice(),
    statusMessage: snapshot.statusMessage,
    restoreConflict: snapshot.restoreConflict,
  };
}
