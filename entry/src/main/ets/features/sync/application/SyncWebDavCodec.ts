import type { JsonObject } from '@reader/core-harmony';
import util from '@ohos.util';
import url from '@ohos.url';
import {
  LOCAL_RECOVERY_ENCRYPTED_ENVELOPE_BYTES,
  type LocalRecoveryOutcomeState,
} from '../../../common/LocalRecoveryFormat';
import type { SyncHostConfigurationGateway } from './SyncHostConfiguration';
import type { SyncPresentationFacts } from './SyncOperationProjection';
import type { WebDavArchiveRow, WebDavLibraryBackup } from './WebDavLibraryBackup';
import type { WebDavAutoBackupFrequency } from './WebDavAutoBackupPolicy';
import type {
  StoredWebDavConfig,
  StoredWebDavState,
  WebDavBackupJournal,
  WebDavConfigIntent,
} from './WebDavConfiguration';

export const DEFAULT_WEBDAV_DIRECTORY: string = '/ReaderBackup/ReaderHarmony';
export const MAX_TRANSACTION_STEPS: number = 12;
export const MAX_TRANSACTION_REQUESTS: number = 100;
export const MAX_WEBDAV_DIRECTORY_LENGTH: number = 4096;
export const MAX_WEBDAV_BACKUP_PASSWORD_BYTES: number = 1024;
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
export const WEBDAV_THEME_LEGACY_SCHEME_UNAVAILABLE: string = '备份中的旧主题无法确认显示方案，请重新选择主题后重试';
export const WEBDAV_STORAGE_APPLY_NOT_CONFIRMED: string = '本机配置写入尚未确认，请稍后重试';
export const WEBDAV_BUSY: string = '同步服务正忙，请稍后重试';
export const WEBDAV_TIMEOUT: string = '同步请求超时，请检查网络后重试';
export const WEBDAV_RESOURCE_EXHAUSTED: string = '当前资源占用过高，请稍后重试';
export const WEBDAV_INSUFFICIENT_STORAGE: string = '远端 WebDAV 存储空间不足或文件超出服务端限制（HTTP 507/413），请清理远端空间后重试';
export const WEBDAV_PASSPHRASE_ERROR: string = '恢复加密口令不正确或备份密文未通过校验，请核对备份密码后重试';
export const WEBDAV_TLS_FAILED: string = 'HTTPS 证书校验失败；若为局域网自签证书，请在服务器配置中开启「信任自签证书」';
export const WEBDAV_TLS_HANDSHAKE_FAILED: string = 'HTTPS 安全连接建立失败，请检查服务器证书与地址';
export const WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES: number = LOCAL_RECOVERY_ENCRYPTED_ENVELOPE_BYTES;

const WEBDAV_TLS_ERROR_CODES: ReadonlySet<number> = new Set<number>([2300035, 2300051, 2300060, 2300077, 2300083]);
const WEBDAV_TLS_MESSAGE_PATTERN =
  /(?:ssl|tls|cert(?:ificate)?|handshake|x509|peer verification|certificate verify|2300035|2300051|2300060|2300077|2300083)/i;

export function isWebDavStorageLimitStatus(status: number): boolean {
  return status === 507 || status === 413;
}

export function isWebDavTlsError(error: unknown): boolean {
  if (error === null || error === undefined) return false;
  if (error instanceof Error && WEBDAV_TLS_MESSAGE_PATTERN.test(error.message)) return true;
  if (typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; message?: unknown; details?: { platformCode?: unknown } };
  if (typeof candidate.message === 'string' && WEBDAV_TLS_MESSAGE_PATTERN.test(candidate.message)) return true;
  if (typeof candidate.code === 'number' && WEBDAV_TLS_ERROR_CODES.has(candidate.code)) return true;
  const platformCode = candidate.details?.platformCode;
  if (typeof platformCode === 'number' && WEBDAV_TLS_ERROR_CODES.has(platformCode)) return true;
  return false;
}

export function isPackageRejectedError(error: unknown): boolean {
  if (error === null || error === undefined || typeof error !== 'object') return false;
  const event = (error as WebDavHttpEventEnvelope).event;
  const failure = event?.error ?? (error as WebDavHttpEventError);
  if (failure?.details?.reason === 'packageRejected') return true;
  if (typeof failure?.message === 'string' &&
    /library package authentication/i.test(failure.message)) {
    return true;
  }
  return error instanceof Error && /packageRejected|library package authentication/i.test(error.message);
}

export interface WebDavBackupOriginalSizeEntry {
  sha256: string;
  byteLength: number;
}

/**
 * Total bytes for WebDAV cloud upload (`books/<sha256>/`), where identical
 * original digests are uploaded and stored once.
 * Note: `.readerbackup` sequential streams produced by `LocalRecoveryGateway.writeArchive()`
 * emit one payload per `row.included === true` row without SHA-256 deduplication;
 * use `computeSequentialRecoveryTotalBytes()` when pre-checking `.readerbackup` size.
 */
export function computeWebDavBackupTotalBytes(
  metadataBytes: number,
  originals: ReadonlyArray<WebDavBackupOriginalSizeEntry>,
): number {
  const seen = new Set<string>();
  let total = metadataBytes;
  for (const entry of originals) {
    if (seen.has(entry.sha256)) continue;
    seen.add(entry.sha256);
    total += entry.byteLength;
  }
  return total;
}

/**
 * Total bytes for a sequential `.readerbackup` stream that emits one original
 * payload per row (matching `LocalRecoveryGateway.writeArchive()` and `open()`).
 */
export function computeSequentialRecoveryTotalBytes(
  headerBytes: number,
  originals: ReadonlyArray<WebDavBackupOriginalSizeEntry>,
  envelopeOverheadBytes: number = LOCAL_RECOVERY_ENCRYPTED_ENVELOPE_BYTES,
): number {
  let total = headerBytes + envelopeOverheadBytes;
  for (const entry of originals) {
    total += entry.byteLength;
  }
  return total;
}

export interface WebDavHttpEventErrorDetails {
  reason?: string;
  code?: string;
}

export interface WebDavHttpEventError {
  code?: string;
  message?: string;
  details?: WebDavHttpEventErrorDetails;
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

export interface WebDavBookArchiveRef {
  bookSha256: string;
  encryptedSha256: string;
}

export type WebDavBookVerificationMode = 'contentVerified' | 'metadataReused';

export interface WebDavMetaDocument {
  format?: string;
  version?: number;
  libraryId?: string;
  writerInstanceId?: string;
  backupKind?: 'auto' | 'manual';
  originalVerification?: WebDavBookVerificationMode;
  createdAt?: number;
  packageSha256?: string;
  includeOriginals?: boolean;
  includedBooks?: string[];
  originalArchives?: WebDavBookArchiveRef[];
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
  webdavPath: string;
  allowInsecureTls?: boolean;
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

export type SyncRecoveryOutcomeState = LocalRecoveryOutcomeState;

export type SyncLibraryBackupState = SyncRecoveryOutcomeState | 'notConfigured' | 'authentication' | 'unchanged' |
  'readOnly' | 'empty' | 'missingDirectory' | 'providerChanged' | 'conflict' | 'unconfirmed' |
  'listed' | 'retirementCompleted' | 'cleanupFailed' | 'insufficientStorage' | 'passphraseError' | 'tlsError';

export interface SyncLibraryBackupResult {
  state: SyncLibraryBackupState;
  fileName?: string;
  included?: number;
  missing?: number;
  expectedOriginals?: number;
  missingOriginals?: string[];
  reusedOriginals?: number;
  originalVerification?: WebDavBookVerificationMode;
  cleanupFailed?: boolean;
  cleanupFailedCount?: number;
  cleanupDetail?: string;
  tooLargeScope?: 'meta' | 'total';
  tlsInsecureAllowed?: boolean;
  archives?: SyncLibraryArchiveRow[];
}

export interface SyncLibraryArchiveRow extends WebDavArchiveRow {
  providerIdentity: string;
}

export interface SyncLibraryBackupConfiguration {
  url: string;
  user: string;
  directory: string;
  allowInsecureTls: boolean;
  autoBackupFrequency: WebDavAutoBackupFrequency;
  includeOriginals: boolean;
  preferencesReadError?: boolean;
  cleanupFailedCount?: number;
  lastMissingOriginalsCount?: number;
  lastMissingOriginals?: string[];
  lastOriginalVerification?: WebDavBookVerificationMode;
  configured: boolean;
  backupPasswordMissing?: boolean;
  providerIdentity?: string;
  pendingConfigId?: string;
  configNeedsOriginal?: boolean;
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
  webdavPath: DEFAULT_WEBDAV_DIRECTORY,
  history: [],
  statusMessage: '',
};

function webDavDiagnosticMessage(code: string | undefined, text: string | undefined): string | undefined {
  const upperCode = typeof code === 'string' ? code.toUpperCase() : '';
  if (upperCode === 'BUSY') return WEBDAV_BUSY;
  if (upperCode === 'TIMEOUT') return WEBDAV_TIMEOUT;
  if (upperCode === 'RESOURCE_EXHAUSTED') return WEBDAV_RESOURCE_EXHAUSTED;
  if (typeof text !== 'string' || text.length === 0) return undefined;
  const upper = text.toUpperCase();
  if (upper.includes('THEME_LEGACY_SCHEME_UNAVAILABLE')) return WEBDAV_THEME_LEGACY_SCHEME_UNAVAILABLE;
  if (upper.includes('STORAGEAPPLYNOTCONFIRMED') || upper.includes('STORAGE_APPLY_NOT_CONFIRMED')) {
    return WEBDAV_STORAGE_APPLY_NOT_CONFIRMED;
  }
  if (upper.includes('RESOURCE_EXHAUSTED')) return WEBDAV_RESOURCE_EXHAUSTED;
  if (upper.includes('TIMEOUT')) return WEBDAV_TIMEOUT;
  if (/\bBUSY\b/.test(upper)) return WEBDAV_BUSY;
  if (/\bHTTP\s*(?:507|413)\b/.test(upper) || upper.includes('INSUFFICIENT_STORAGE')) {
    return WEBDAV_INSUFFICIENT_STORAGE;
  }
  if (upper.includes('PACKAGEREJECTED') || upper.includes('LIBRARY PACKAGE AUTHENTICATION')) {
    return WEBDAV_PASSPHRASE_ERROR;
  }
  return undefined;
}

/** Project only finite messages. Raw native and HTTP errors can contain secrets. */
export function syncFailureMessage(error: unknown, allowInsecureTls: boolean = false): string {
  if (isPackageRejectedError(error)) return WEBDAV_PASSPHRASE_ERROR;
  if (isWebDavTlsError(error)) return allowInsecureTls ? WEBDAV_TLS_HANDSHAKE_FAILED : WEBDAV_TLS_FAILED;
  if (error instanceof Error) {
    const diagnostic = webDavDiagnosticMessage(undefined, error.message);
    if (diagnostic !== undefined) return diagnostic;
    if ([
      WEBDAV_AUTH_FAILED, WEBDAV_READBACK_FAILED, WEBDAV_RETENTION_UNOWNED, WEBDAV_PROVIDER_CHANGED, WEBDAV_NOT_CONFIGURED,
      WEBDAV_EMPTY, WEBDAV_INVALID_BACKUP, WEBDAV_RESTORE_PENDING, WEBDAV_CANCELLED,
      WEBDAV_INSUFFICIENT_STORAGE, WEBDAV_PASSPHRASE_ERROR, WEBDAV_TLS_FAILED, WEBDAV_TLS_HANDSHAKE_FAILED,
      '请设置独立的备份加密密码', '安全配置中没有备份加密密码',
    ].includes(error.message)) return error.message;
  }
  if (error === null || typeof error !== 'object') return WEBDAV_FAILURE;
  const event = (error as WebDavHttpEventEnvelope).event;
  const failure = event?.error ?? (error as WebDavHttpEventError);
  if (failure?.code === 'CANCELLED') return WEBDAV_CANCELLED;
  const diagnostic = webDavDiagnosticMessage(failure?.code,
    typeof failure?.message === 'string' ? failure.message : failure?.details?.reason);
  if (diagnostic !== undefined) return diagnostic;
  const detailReason = typeof failure?.details?.reason === 'string' ? failure.details.reason : undefined;
  if (detailReason !== undefined) {
    const reasonDiagnostic = webDavDiagnosticMessage(undefined, detailReason);
    if (reasonDiagnostic !== undefined) return reasonDiagnostic;
  }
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

function boundedText(value: unknown, max: number, name: string, trim: boolean = true): string {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f\u007f]/.test(value) ||
    (trim && (value.length === 0 || value !== value.trim()))) throw new Error(`${name}无效`);
  return value;
}

function optionalNonnegativeInteger(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(`${name}无效`);
  return value;
}

export function decodeWebDavTransaction(data: JsonObject, hostConfiguration: SyncHostConfigurationGateway): CoreWebDavTransaction {
  const status = data['status'];
  if (typeof status !== 'string' || !['hostRequired', 'conflict', 'applyRequired', 'completed'].includes(status)) {
    throw new Error('WebDAV 同步结果格式无效');
  }
  const transactionId = boundedText(data['transactionId'], 128, 'WebDAV 事务身份');
  const phase = boundedText(data['phase'], 256, 'WebDAV 同步阶段');
  const network = data['requests'];
  const requests: JsonObject[] = [];
  if (network !== undefined) {
    if (!Array.isArray(network)) throw new Error('WebDAV 同步请求列表格式无效');
    if (network.length > MAX_TRANSACTION_REQUESTS) {
      throw new Error(`WebDAV 同步请求数超过 ${MAX_TRANSACTION_REQUESTS} 项限制`);
    }
    for (let index = 0; index < network.length; index += 1) {
      requests.push(requireSyncJsonObject(network[index], `WebDAV 网络请求[${index}]`));
    }
  }
  const host = data['hostConfig'];
  let hostConfig: JsonObject | undefined;
  if (host !== undefined) {
    if (status !== 'applyRequired' && !(status === 'completed' && phase === 'restoreReceiptPresent')) {
      throw new Error('未经手动确认不能应用本机配置');
    }
    hostConfig = requireSyncJsonObject(host, 'WebDAV 本机配置');
    hostConfiguration.decode(hostConfig);
  }
  if (data['themeMigrationReason'] !== undefined) boundedText(data['themeMigrationReason'], 256, '主题迁移信息格式', false);
  return {
    transactionId, status, phase, requests, hostConfig,
    storageApply: data['storageApply'] === undefined ? undefined : requireSyncJsonObject(data['storageApply'], 'WebDAV 存储数据'),
    conflict: data['conflict'] === undefined ? undefined : requireSyncJsonObject(data['conflict'], 'WebDAV 冲突信息'),
    backupId: data['backupId'] === undefined ? undefined : boundedText(data['backupId'], 256, 'WebDAV 备份标识'),
    remotePath: data['remotePath'] === undefined ? undefined : boundedText(data['remotePath'], 4096, 'WebDAV 远端路径'),
    contentBytes: optionalNonnegativeInteger(data['contentBytes'], 'WebDAV 备份大小'),
    deletedCount: optionalNonnegativeInteger(data['deletedCount'], 'WebDAV 删除数量'),
  };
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

function canonicalWebDavComparisonUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  try {
    const parsed = url.URL.parseURL(trimmed);
    const port = parsed.port && parsed.port !== '443' ? `:${parsed.port}` : '';
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${port}${pathname}`;
  } catch (_) {
    return trimmed;
  }
}

export function canReuseSavedWebDavBackupPassword(
  urlInput: string,
  userInput: string,
  savedUrl: string,
  savedUser: string,
  hasSavedBackupPassword: boolean,
): boolean {
  if (!hasSavedBackupPassword) {
    return false;
  }
  let normalizedInput: string;
  let normalizedSaved: string;
  try {
    normalizedInput = requireWebDavBaseUrl(urlInput);
    normalizedSaved = requireWebDavBaseUrl(savedUrl);
  } catch (_) {
    return false;
  }
  const stored: StoredWebDavConfig = {
    url: canonicalWebDavComparisonUrl(normalizedSaved),
    directory: DEFAULT_WEBDAV_DIRECTORY,
    user: savedUser.trim(),
    password: '',
    backupPassword: 'saved',
    allowInsecureTls: false,
  };
  return reuseWebDavSecret('', stored, canonicalWebDavComparisonUrl(normalizedInput), userInput.trim(), true) === 'saved';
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
  if (existing !== null &&
    canonicalWebDavComparisonUrl(existing.url) === canonicalWebDavComparisonUrl(normalizedUrl) &&
    existing.user === user) {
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
  const passwordBytes = new util.TextEncoder('utf-8').encodeInto(config.backupPassword).length;
  if (passwordBytes > MAX_WEBDAV_BACKUP_PASSWORD_BYTES) {
    throw new Error(`备份加密密码 UTF-8 长度不能超过 ${MAX_WEBDAV_BACKUP_PASSWORD_BYTES} 字节`);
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
    configSaveOperationId: snapshot.configSaveOperationId,
    configSaveIntent: snapshot.configSaveIntent,
    configSaveHeadMatchesOriginal: snapshot.configSaveHeadMatchesOriginal,
    canContinueConfigSave: snapshot.canContinueConfigSave,
    configSavePayloadAvailable: snapshot.configSavePayloadAvailable,
    backupReceipt: snapshot.backupReceipt,
    restoreRecoveryOperationId: snapshot.restoreRecoveryOperationId,
    webdavUrl: snapshot.webdavUrl,
    webdavUser: snapshot.webdavUser,
    webdavPath: snapshot.webdavPath,
    allowInsecureTls: snapshot.allowInsecureTls,
    history: snapshot.history.slice(),
    statusMessage: snapshot.statusMessage,
    restoreConflict: snapshot.restoreConflict,
    facts: snapshot.facts,
  };
}
