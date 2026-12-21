import type { JsonObject } from '@reader/core-harmony';

export const BOOKSHELF_DROP_FILE_LIMIT = 50;
export const READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE = 'reader-bookshelf-local-import-intent-v1.json';

export interface PendingLocalImportTargetRecord {
  bookId: string;
  existedBeforeImport: boolean;
  existedBeforeImportUnknown?: boolean;
  transactionId?: string;
}

export type ImportTransactionQueryDecision =
  | 'omitted'
  | 'committed_with_token'
  | 'committed_without_token'
  | 'rolled_back'
  | 'finalized'
  | 'invalid'
  | 'unavailable';

export interface ExpectedImportTransactionIdentity {
  expectedSourceId?: string;
  expectedBookId?: string;
  expectedLibraryId?: string;
  expectedJournalSha256?: string;
}

/**
 * Classify `import.transaction.query(transactionId)` per SPEC_2 §4.2 (all 7 branches).
 * Missing/omitted receipt, committed (with or without rollbackToken), malformed/wrong
 * identity, and unavailable errors are all strictly distinct from `finalized`.
 */
export function classifyImportTransactionQueryResponse(
  data: JsonObject | undefined,
  expectedTransactionId: string,
  expectedIdentity?: ExpectedImportTransactionIdentity,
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
  if (expectedIdentity?.expectedSourceId !== undefined && rec['sourceId'] !== expectedIdentity.expectedSourceId) {
    return 'invalid';
  }
  if (expectedIdentity?.expectedBookId !== undefined && rec['bookId'] !== expectedIdentity.expectedBookId) {
    return 'invalid';
  }
  if (expectedIdentity?.expectedLibraryId !== undefined && rec['libraryId'] !== expectedIdentity.expectedLibraryId) {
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
        typeof body === 'object' && body !== null && !Array.isArray(body)) {
        const bodyRecord = body as JsonObject;
        const journal = bodyRecord['journal'];
        const journalValid = typeof journal === 'object' && journal !== null && !Array.isArray(journal);
        const shaValid = expectedIdentity?.expectedJournalSha256 === undefined ||
          bodyRecord['journalSha256'] === expectedIdentity.expectedJournalSha256;
        if (bodyRecord['transactionId'] === expectedTransactionId && journalValid && shaValid) {
          return 'committed_with_token';
        }
      }
    }
    return 'invalid';
  }
  return 'invalid';
}

export function parsePendingLocalImportTargets(raw: string): PendingLocalImportTargetRecord[] | undefined {
  if (raw.trim().length === 0) return [];
  try {
    const parsed = JSON.parse(raw) as { version?: unknown; targets?: unknown };
    if (parsed?.version !== 1 || !Array.isArray(parsed.targets)) return undefined;
    const valid: PendingLocalImportTargetRecord[] = [];
    for (const item of parsed.targets) {
      if (typeof item === 'object' && item !== null &&
        typeof (item as { bookId?: unknown }).bookId === 'string' &&
        (item as { bookId: string }).bookId.length > 0 &&
        typeof (item as { existedBeforeImport?: unknown }).existedBeforeImport === 'boolean') {
        const record: PendingLocalImportTargetRecord = {
          bookId: (item as PendingLocalImportTargetRecord).bookId,
          existedBeforeImport: (item as PendingLocalImportTargetRecord).existedBeforeImport,
        };
        if ((item as { existedBeforeImportUnknown?: unknown }).existedBeforeImportUnknown === true) {
          record.existedBeforeImportUnknown = true;
        }
        const txId = (item as { transactionId?: unknown }).transactionId;
        if (typeof txId === 'string' && txId.length > 0) {
          record.transactionId = txId;
        }
        valid.push(record);
      }
    }
    return valid;
  } catch (_) {
    return undefined;
  }
}

export function parsePendingLocalImportIntentBookIds(raw: string): Set<string> | undefined {
  const targets = parsePendingLocalImportTargets(raw);
  if (targets === undefined) return undefined;
  const ids = new Set<string>();
  for (const item of targets) {
    ids.add(item.bookId);
  }
  return ids;
}

export type LocalImportFailureCode = 'positionMigration' | 'incomplete' | 'tooLarge' | 'noSpace' |
  'invalidBook' | 'unsupportedFormat' | 'readFailed' | 'recoveryPending' | 'unknown';
export interface LocalImportFailure { code: LocalImportFailureCode; message: string; }

/** Host selection rejection, before staging or import dispatch. This typed
 * boundary must never be inferred from an arbitrary import exception. */
export class LocalBookSelectionFailure extends Error {
  readonly reason: 'selectionLimit' | 'invalidSelection';
  constructor(reason: 'selectionLimit' | 'invalidSelection') {
    super(reason === 'selectionLimit' ? '本次最多选择50个文件，尚未导入，请重新选择' : '文件选择无效，尚未导入，请重新选择');
    this.name = 'LocalBookSelectionFailure';
    this.reason = reason;
  }
}

export function localImportFailure(reason: string, recoveryPending: boolean = false): LocalImportFailure {
  if (recoveryPending) { return { code: 'recoveryPending', message: '结果未确认，请重启后检查书架' }; }
  const value = reason.toLowerCase();
  if (value.includes('position_migration_required')) { return { code: 'positionMigration', message: '目录已变化，已保留原有进度和书签，暂未覆盖旧书' }; }
  if (/not_readable|incomplete|unverified|metadataonly|requires_renderer_or_ocr/.test(value)) { return { code: 'incomplete', message: '正文不完整或暂不支持完整阅读，请保留原文件' }; }
  if (/no space|enospc|disk full|insufficient.*space|空间/.test(value)) { return { code: 'noSpace', message: '空间不足，请清理后重试' }; }
  if (/exceed|too large|limit|budget|超限/.test(value)) { return { code: 'tooLarge', message: '文件或章节过大，请换一本书' }; }
  if (/epub|decode|parse|format|chapter|mobi_signature|umd_magic|container\.xml|opf:package|unsupported.*encoding|empty|格式|解析/.test(value)) {
    return { code: 'invalidBook', message: '文件损坏或格式不支持，请换文件' };
  }
  if (/read|open|staging|document|读取/.test(value)) { return { code: 'readFailed', message: '文件读取失败，请重新选择' }; }
  return { code: 'unknown', message: '导入失败，请重试' };
}

export type LocalImportItem = {
  fileName: string;
  state: 'success' | 'failed';
  /** From the bookshelf add receipt or a verified existing content identity. */
  disposition?: 'created' | 'existing';
  /** The shelf ACK is durable even when the import journal needs later cleanup. */
  cleanupDeferred?: boolean;
  failure?: LocalImportFailure;
};

export type LocalImportBatch = {
  state: 'cancelled' | 'completed';
  imported: number;
  failed: number;
  items: LocalImportItem[];
};

export const LOCAL_REMATERIALIZE_FALLBACK_MESSAGE =
  '本地书籍内容尚未就绪或原文件缺失，请重新导入原书后重试。';
export const LOCAL_REMATERIALIZE_MIGRATION_MESSAGE =
  '本地书籍目录或进度校验未通过，已保留原有阅读进度与书签，请检查目录规则或重新导入原书。';

interface LocalBookRecoveryFailure {
  message: string;
  activation: () => boolean;
}
const rematerializeFailureMessages = new Map<string, LocalBookRecoveryFailure>();

export function clearLocalBookRematerializeFailureMessage(bookId: string): void {
  const normalized = bookId.trim();
  if (normalized.length > 0) rematerializeFailureMessages.delete(normalized);
}

export function recordLocalBookRematerializeFailureMessage(bookId: string, message: string, activation: () => boolean): void {
  const normalized = bookId.trim();
  if (normalized.length > 0) rematerializeFailureMessages.set(normalized, { message, activation });
}

export function localBookRematerializeFailureMessage(bookId: string): string {
  const failure = rematerializeFailureMessages.get(bookId.trim());
  return failure?.activation() ? failure.message : LOCAL_REMATERIALIZE_FALLBACK_MESSAGE;
}

export interface LocalBookOriginalReclaimParams {
  bookId?: string;
  sha256?: string;
}

export interface LocalBookOriginalReclaimEvaluation {
  readonly reclaimable: boolean;
  readonly blockerCount: number;
  readonly reason: string;
}

export interface LocalBookOriginalReclaimRequestOptions {
  readonly timeoutMs?: number;
  readonly canDispatch?: () => boolean;
  readonly shouldCancel?: () => boolean;
}

export interface LocalBookOriginalReclaimResult {
  readonly data: JsonObject;
}

export interface LocalBookOriginalReclaimRuntime {
  request(
    method: string,
    params: JsonObject,
    options?: LocalBookOriginalReclaimRequestOptions,
  ): Promise<LocalBookOriginalReclaimResult>;
}

export function extractLocalBookSha256(bookId: string): string | undefined {
  const match = /^local:([0-9a-f]{64})$/.exec(bookId.trim());
  return match !== null ? match[1] : undefined;
}

export function resolveLocalBookOriginalReclaimParams(
  bookId?: string,
  sha256?: string,
): LocalBookOriginalReclaimParams | undefined {
  const params: LocalBookOriginalReclaimParams = {};
  const trimmedBookId = typeof bookId === 'string' ? bookId.trim() : '';
  if (trimmedBookId.length > 0) {
    params.bookId = trimmedBookId;
  }
  const trimmedSha = typeof sha256 === 'string' ? sha256.trim() : '';
  if (trimmedSha.length > 0) {
    if (!/^[a-fA-F0-9]{64}$/.test(trimmedSha)) {
      return undefined;
    }
    params.sha256 = trimmedSha.toLowerCase();
  } else if (trimmedBookId.length > 0) {
    const derived = extractLocalBookSha256(trimmedBookId);
    if (derived !== undefined) {
      params.sha256 = derived;
    }
  }
  if (params.bookId === undefined && params.sha256 === undefined) {
    return undefined;
  }
  return params;
}

export function evaluateLocalBookOriginalReclaimResponse(
  rawData: unknown,
  expected: LocalBookOriginalReclaimParams,
): LocalBookOriginalReclaimEvaluation {
  if (rawData === null || typeof rawData !== 'object' || Array.isArray(rawData)) {
    return { reclaimable: false, blockerCount: 0, reason: 'invalid_payload' };
  }
  const data = rawData as Record<string, unknown>;
  const reclaimable = data['reclaimable'];
  const checkedRevision = data['checkedRevision'];
  const blockers = data['blockers'];
  if (typeof reclaimable !== 'boolean' ||
    typeof checkedRevision !== 'string' || checkedRevision.trim().length === 0 ||
    !Array.isArray(blockers)) {
    return { reclaimable: false, blockerCount: 0, reason: 'invalid_fields' };
  }
  if (expected.bookId !== undefined && data['bookId'] !== expected.bookId) {
    return { reclaimable: false, blockerCount: 0, reason: 'book_id_mismatch' };
  }
  if (expected.sha256 !== undefined && data['sha256'] !== expected.sha256) {
    return { reclaimable: false, blockerCount: 0, reason: 'sha256_mismatch' };
  }
  for (const item of blockers) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      return { reclaimable: false, blockerCount: blockers.length, reason: 'invalid_blocker' };
    }
    const row = item as Record<string, unknown>;
    if (typeof row['category'] !== 'string' || row['category'].trim().length === 0 ||
      typeof row['source'] !== 'string' || row['source'].trim().length === 0 ||
      typeof row['reason'] !== 'string' || row['reason'].trim().length === 0) {
      return { reclaimable: false, blockerCount: blockers.length, reason: 'invalid_blocker' };
    }
  }
  if (blockers.length > 0) {
    return { reclaimable: false, blockerCount: blockers.length, reason: 'blocked_by_references' };
  }
  if (!reclaimable) {
    return { reclaimable: false, blockerCount: 0, reason: 'not_reclaimable' };
  }
  return { reclaimable: true, blockerCount: 0, reason: 'ok' };
}

export async function verifyLocalBookOriginalReclaimable(
  runtime: LocalBookOriginalReclaimRuntime,
  bookId: string | undefined,
  sha256: string | undefined,
  options?: LocalBookOriginalReclaimRequestOptions,
): Promise<LocalBookOriginalReclaimEvaluation> {
  const params = resolveLocalBookOriginalReclaimParams(bookId, sha256);
  if (params === undefined) {
    return { reclaimable: false, blockerCount: 0, reason: 'invalid_params' };
  }
  if (options?.canDispatch?.() === false || options?.shouldCancel?.() === true) {
    return { reclaimable: false, blockerCount: 0, reason: 'cancelled' };
  }
  const requestParams: JsonObject = {};
  if (params.bookId !== undefined) requestParams['bookId'] = params.bookId;
  if (params.sha256 !== undefined) requestParams['sha256'] = params.sha256;
  try {
    const result = await runtime.request('local_book.original.reclaim.verify', requestParams, options);
    if (options?.shouldCancel?.() === true) {
      return { reclaimable: false, blockerCount: 0, reason: 'cancelled' };
    }
    return evaluateLocalBookOriginalReclaimResponse(result.data, params);
  } catch (error) {
    const code = (error as { event?: { error?: { code?: unknown } } } | null | undefined)?.event?.error?.code;
    const reason = code === 'UNKNOWN_METHOD' ? 'rpc_unknown_method'
      : code === 'INVALID_PARAMS' ? 'rpc_invalid_params'
      : code === 'BUSY' ? 'rpc_busy'
      : error instanceof Error && /timeout/i.test(error.message) ? 'rpc_timeout'
      : 'rpc_error';
    return { reclaimable: false, blockerCount: 0, reason };
  }
}
