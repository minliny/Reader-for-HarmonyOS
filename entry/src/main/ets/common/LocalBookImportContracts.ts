export const BOOKSHELF_DROP_FILE_LIMIT = 50;
export const READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE = 'reader-bookshelf-local-import-intent-v1.json';

export interface PendingLocalImportTargetRecord {
  bookId: string;
  existedBeforeImport: boolean;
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
        valid.push({
          bookId: (item as PendingLocalImportTargetRecord).bookId,
          existedBeforeImport: (item as PendingLocalImportTargetRecord).existedBeforeImport,
        });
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

const rematerializeFailureMessages: Map<string, string> = new Map<string, string>();

export function clearLocalBookRematerializeFailureMessage(bookId: string): void {
  const normalized = bookId.trim();
  if (normalized.length > 0) rematerializeFailureMessages.delete(normalized);
}

export function recordLocalBookRematerializeFailureMessage(bookId: string, message: string): void {
  const normalized = bookId.trim();
  if (normalized.length > 0) rematerializeFailureMessages.set(normalized, message);
}

export function localBookRematerializeFailureMessage(bookId: string): string {
  return rematerializeFailureMessages.get(bookId.trim()) ?? LOCAL_REMATERIALIZE_FALLBACK_MESSAGE;
}
