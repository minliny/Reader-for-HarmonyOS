export type WebDavAutoBackupFrequency = 'off' | 'daily' | 'onBackground';

export const WEBDAV_AUTO_BACKUP_RETENTION_LIMIT = 10;
export const WEBDAV_AUTO_BACKUP_DEBOUNCE_MS = 10 * 60 * 1000;
export const WEBDAV_AUTO_BACKUP_DAILY_MS = 24 * 60 * 60 * 1000;

const WEBDAV_BACKUP_NAME_TIME_PATTERN =
  /^reader-backup-([0-9]{4})-([0-9]{2})-([0-9]{2})_([0-9]{2})-([0-9]{2})-([0-9]{2})(?:_([0-9]{1,3}))?(?:Z)?\.zip$/;

export interface WebDavAutoBackupState {
  frequency: WebDavAutoBackupFrequency;
  lastAttemptAt: number;
  lastSuccessAt: number;
  lastPackageSha256: string;
  lastProviderIdentity?: string;
  lastBusinessDigest?: string;
  lastIncludeOriginals?: boolean;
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
  const base = `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`;
  if (match[7] === undefined) return base;
  return `${base}.${match[7].padStart(3, '0')}`;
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
  fileNamesNewestFirst: string[],
  keepCount: number = WEBDAV_AUTO_BACKUP_RETENTION_LIMIT,
): string[] {
  const safeKeep = Math.max(1, Math.floor(keepCount));
  if (fileNamesNewestFirst.length <= safeKeep) return [];
  return fileNamesNewestFirst.slice(safeKeep);
}
