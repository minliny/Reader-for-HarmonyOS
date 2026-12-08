import { errorMessageOf } from '../common/ErrorMessage';

export type ReaderStartupStorageFailureReason =
  'storage-schema-too-new' |
  'storage-identity-mismatch' |
  'storage-migration-backup-failed' |
  'storage-open-failed';

export interface ReaderStartupStorageFailurePresentation {
  readonly reason: ReaderStartupStorageFailureReason;
  readonly retryable: boolean;
  readonly title: string;
  readonly message: string;
}

const PRESENTATION_SCHEMA_TOO_NEW: ReaderStartupStorageFailurePresentation = {
  reason: 'storage-schema-too-new',
  retryable: false,
  title: '需要更新应用版本',
  message: '本地书库数据版本高于当前应用支持范围。现有数据已原样保留，未被修改；请更新到最新版本后再打开。',
};

const PRESENTATION_IDENTITY_MISMATCH: ReaderStartupStorageFailurePresentation = {
  reason: 'storage-identity-mismatch',
  retryable: false,
  title: '应用存储组件校验未通过',
  message: '当前安装包与内置核心存储组件不匹配。现有数据已原样保留，请重新安装完整版本。',
};

const PRESENTATION_MIGRATION_BACKUP_FAILED: ReaderStartupStorageFailurePresentation = {
  reason: 'storage-migration-backup-failed',
  retryable: true,
  title: '升级前本地备份未完成',
  message: '升级书库前的本地备份未能完成，现有数据已原样保留。请确认设备剩余存储空间充足后重试。',
};

const PRESENTATION_STORAGE_OPEN_FAILED: ReaderStartupStorageFailurePresentation = {
  reason: 'storage-open-failed',
  retryable: true,
  title: '无法打开本地书库',
  message: '本地数据库未能安全打开，现有数据已原样保留，不会自动清空。请重试或重启应用。',
};

function recordObject(value: unknown): Record<string, Object> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, Object> : undefined;
}

function failureCategoryOf(error: unknown): string | undefined {
  const raw = recordObject(error);
  const event = recordObject(raw?.['event']);
  const failure = recordObject(event?.['error']) ?? recordObject(raw?.['error']) ?? raw;
  const details = recordObject(failure?.['details']);
  const category = details?.['category'];
  return typeof category === 'string' ? category : undefined;
}

/** Classifies fatal pre-UI Core storage admission, schema-version, and SQLite
 * open failures so production startup surfaces explicit non-destructive recovery. */
export function classifyStartupStorageFailure(error: unknown): ReaderStartupStorageFailurePresentation | undefined {
  const category = failureCategoryOf(error);
  const message = errorMessageOf(error);
  if (category === 'STORAGE_SCHEMA_TOO_NEW' || category === 'STORAGE_DATA_FORMAT_TOO_NEW' ||
    message.includes('storage schema too new') || message.includes('storage data format too new')) {
    return PRESENTATION_SCHEMA_TOO_NEW;
  }
  if (message.includes('STORAGE_BOOTSTRAP_IDENTITY_MISMATCH') ||
    message.includes('STORAGE_BOOTSTRAP_IDENTITY_RETIRED') ||
    message.includes('Reader Core build changed after storage admission')) {
    return PRESENTATION_IDENTITY_MISMATCH;
  }
  if (message.includes('migration backup slots exhausted') ||
    message.includes('migration backup time budget exhausted') ||
    message.includes('migration backup')) {
    return PRESENTATION_MIGRATION_BACKUP_FAILED;
  }
  if (category === 'STORAGE_FAILURE' ||
    category === 'STORAGE_OPEN_FAILED' ||
    category === 'STORAGE_BOOTSTRAP_FAILED' ||
    category === 'STORAGE_MIGRATION_FAILED' ||
    message.includes('STORAGE_OPEN_FAILED') ||
    message.includes('STORAGE_BOOTSTRAP_') ||
    message.includes('failed to open Core SQLite database') ||
    message.includes('failed to create Core data directory') ||
    message.includes('storageLayout.') ||
    message.includes('storageMigration')) {
    return PRESENTATION_STORAGE_OPEN_FAILED;
  }
  return undefined;
}

export function shouldRethrowStartupFailure(
  coreStarted: boolean,
  requiresFixtureSeed: boolean,
  error: unknown,
): boolean {
  return !coreStarted || requiresFixtureSeed || classifyStartupStorageFailure(error) !== undefined;
}

export function startupStorageFailurePresentation(reason: string): ReaderStartupStorageFailurePresentation | undefined {
  if (reason === 'storage-schema-too-new') return PRESENTATION_SCHEMA_TOO_NEW;
  if (reason === 'storage-identity-mismatch') return PRESENTATION_IDENTITY_MISMATCH;
  if (reason === 'storage-migration-backup-failed') return PRESENTATION_MIGRATION_BACKUP_FAILED;
  if (reason === 'storage-open-failed') return PRESENTATION_STORAGE_OPEN_FAILED;
  return undefined;
}
