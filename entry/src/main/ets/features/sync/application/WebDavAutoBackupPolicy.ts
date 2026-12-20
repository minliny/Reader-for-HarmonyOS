export type WebDavAutoBackupFrequency = 'off' | 'daily' | 'onBackground';

export const WEBDAV_AUTO_BACKUP_RETENTION_LIMIT = 10;
export const WEBDAV_AUTO_BACKUP_DEBOUNCE_MS = 10 * 60 * 1000;
export const WEBDAV_AUTO_BACKUP_DAILY_MS = 24 * 60 * 60 * 1000;

export const WEBDAV_BACKUP_NAME_TIME_PATTERN =
  /^reader-backup-([0-9]{4})-([0-9]{2})-([0-9]{2})_([0-9]{2})-([0-9]{2})-([0-9]{2})(?:_([0-9]{1,3}))?(Z)?\.zip$/;

export interface WebDavAutoBackupState {
  frequency: WebDavAutoBackupFrequency;
  lastAttemptAt: number;
  lastSuccessAt: number;
  lastPackageSha256: string;
  lastProviderIdentity?: string;
  lastBusinessDigest?: string;
  lastIncludeOriginals?: boolean;
  lastRemoteArchiveName?: string;
  lastCleanupFailedCount?: number;
  lastMissingOriginalsCount?: number;
  lastMissingOriginals?: string[];
  lastOriginalVerification?: 'contentVerified' | 'metadataReused';
}

export interface WebDavAutoBackupOwner {
  libraryId: string;
  writerInstanceId: string;
  protectFileName?: string;
}

export interface WebDavAutoBackupRetentionEntry {
  fileName: string;
  libraryId?: string;
  writerInstanceId?: string;
  backupKind?: string;
}

export function isWebDavBackupFileName(fileName: string): boolean {
  return WEBDAV_BACKUP_NAME_TIME_PATTERN.test(fileName);
}

export function normalizeWebDavAutoBackupFrequency(raw: unknown): WebDavAutoBackupFrequency {
  if (raw === 'daily' || raw === 'onBackground') return raw;
  return 'off';
}

export function webDavAutoBackupLabel(frequency: WebDavAutoBackupFrequency): string {
  switch (frequency) {
    case 'daily': return '每天';
    case 'onBackground': return '切后台时';
    default: return '关闭';
  }
}

export function formatWebDavBackupDisplayTime(fileName: string): string {
  const match = WEBDAV_BACKUP_NAME_TIME_PATTERN.exec(fileName);
  if (match === null) return fileName;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const time = `${match[4]}:${match[5]}:${match[6]}`;
  const suffix = match[7] === undefined ? '' : `.${match[7].padStart(3, '0')}`;
  if (match[8] !== 'Z') return `${date} ${time}${suffix}`;
  const local = new Date(`${date}T${time}${suffix}Z`);
  if (!Number.isFinite(local.getTime())) return fileName;
  const localDate = [local.getFullYear().toString().padStart(4, '0'),
    (local.getMonth() + 1).toString().padStart(2, '0'), local.getDate().toString().padStart(2, '0')].join('-');
  const localTime = [local.getHours(), local.getMinutes(), local.getSeconds()]
    .map((part: number): string => part.toString().padStart(2, '0')).join(':');
  return `${localDate} ${localTime}${suffix}`;
}

export function shouldRunWebDavAutoBackup(
  trigger: 'foreground' | 'background',
  state: WebDavAutoBackupState,
  nowMs: number,
  retryAttemptAt?: number,
): boolean {
  if (!Number.isFinite(nowMs) || nowMs <= 0) return false;
  if (state.frequency === 'off') return false;
  // Only a retry of the recorded attempt may bypass its debounce entry.
  const sameRecordedAttempt = retryAttemptAt !== undefined && retryAttemptAt > 0 &&
    state.lastAttemptAt === retryAttemptAt && state.lastSuccessAt < retryAttemptAt;
  const recentAttempt = !sameRecordedAttempt && state.lastAttemptAt > 0 && nowMs >= state.lastAttemptAt &&
    (nowMs - state.lastAttemptAt) < WEBDAV_AUTO_BACKUP_DEBOUNCE_MS;
  if (recentAttempt) return false;
  if (state.frequency === 'onBackground') {
    if (trigger !== 'background') return false;
    const recentSuccess = state.lastSuccessAt > 0 && nowMs >= state.lastSuccessAt &&
      (nowMs - state.lastSuccessAt) < WEBDAV_AUTO_BACKUP_DEBOUNCE_MS;
    return !recentSuccess;
  }
  if (state.lastSuccessAt <= 0 || nowMs < state.lastSuccessAt) return true;
  return (nowMs - state.lastSuccessAt) >= WEBDAV_AUTO_BACKUP_DAILY_MS;
}

export function selectWebDavAutoBackupPruneTargets(
  entriesNewestFirst: WebDavAutoBackupRetentionEntry[],
  owner: WebDavAutoBackupOwner,
  keepCount: number = WEBDAV_AUTO_BACKUP_RETENTION_LIMIT,
): string[] {
  if (owner.libraryId.length === 0 || owner.writerInstanceId.length === 0) return [];
  const safeKeep = Math.max(1, Math.floor(keepCount));
  const owned = entriesNewestFirst.filter((entry: WebDavAutoBackupRetentionEntry): boolean =>
    entry.libraryId === owner.libraryId &&
    entry.writerInstanceId === owner.writerInstanceId &&
    entry.backupKind === 'auto');
  if (owned.length <= safeKeep) return [];
  const protectName = owner.protectFileName;
  const protectedInOwned = protectName !== undefined &&
    owned.some((entry: WebDavAutoBackupRetentionEntry): boolean => entry.fileName === protectName);
  const maxOtherKept = protectedInOwned ? safeKeep - 1 : safeKeep;
  let keptOthers = 0;
  const targets: string[] = [];
  for (const entry of owned) {
    if (protectName !== undefined && entry.fileName === protectName) continue;
    if (keptOthers < maxOtherKept) {
      keptOthers += 1;
    } else {
      targets.push(entry.fileName);
    }
  }
  return targets;
}
