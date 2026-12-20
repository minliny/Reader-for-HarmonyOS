import { common } from '@kit.AbilityKit';
import { openReaderApplicationPreferences, type ReaderHostPreferencesStore } from '../../../app/ReaderHostPreferences';
import {
  isWebDavBackupFileName,
  normalizeWebDavAutoBackupFrequency,
  type WebDavAutoBackupFrequency,
  type WebDavAutoBackupState,
} from './WebDavAutoBackupPolicy';
import { WebDavConfiguration } from './WebDavConfiguration';

const STORE_NAME = 'reader_webdav_auto_backup_v1';

function openAutoBackupPreferences(context: common.Context): Promise<ReaderHostPreferencesStore> {
  return openReaderApplicationPreferences(context, STORE_NAME);
}

function withAutoBackupPreferences<T>(
  context: common.Context,
  operation: (store: ReaderHostPreferencesStore) => Promise<T>,
): Promise<T> {
  return WebDavConfiguration.instance.runLocalPreferenceOperation(async (): Promise<T> => {
    const store = await openAutoBackupPreferences(context);
    return operation(store);
  });
}

const KEY_FREQUENCY = 'frequency';
const KEY_INCLUDE_ORIGINALS = 'include_originals';
const KEY_LAST_ATTEMPT_AT = 'last_attempt_at';
const KEY_LAST_SUCCESS_AT = 'last_success_at';
const KEY_LAST_PACKAGE_SHA256 = 'last_package_sha256';
const KEY_LAST_PROVIDER_IDENTITY = 'last_provider_identity';
const KEY_LAST_BUSINESS_DIGEST = 'last_business_digest';
const KEY_LAST_INCLUDE_ORIGINALS = 'last_include_originals';
const KEY_LAST_REMOTE_ARCHIVE_NAME = 'last_remote_archive_name';
const KEY_LAST_CLEANUP_FAILED_COUNT = 'last_cleanup_failed_count';
const KEY_LAST_MISSING_ORIGINALS_COUNT = 'last_missing_originals_count';
const KEY_LAST_MISSING_ORIGINALS = 'last_missing_originals';
const KEY_LAST_ORIGINAL_VERIFICATION = 'last_original_verification';
const MAX_PERSISTED_MISSING_ORIGINALS = 5;

export interface WebDavAutoBackupPreferenceSnapshot {
  state: WebDavAutoBackupState;
  includeOriginals: boolean;
}

export interface WebDavAutoBackupSuccessMetadata {
  remoteArchiveName?: string;
  missingOriginalsCount?: number;
  missingOriginals?: string[];
  originalVerification?: 'contentVerified' | 'metadataReused';
}

function finiteTimestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function nonNegativeCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function parseMissingOriginalsList(raw: unknown): string[] {
  if (typeof raw !== 'string' || raw.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item: unknown): item is string => typeof item === 'string' && item.length > 0 && item.length <= 64)
      .slice(0, MAX_PERSISTED_MISSING_ORIGINALS);
  } catch (_) {
    // Malformed cached summary list degrades cleanly to empty rather than blocking backup preferences.
    return [];
  }
}

async function readStateFromStore(store: ReaderHostPreferencesStore): Promise<WebDavAutoBackupState> {
  const frequency = normalizeWebDavAutoBackupFrequency(await store.get(KEY_FREQUENCY, 'off'));
  const lastAttemptAt = finiteTimestamp(await store.get(KEY_LAST_ATTEMPT_AT, 0));
  const lastSuccessAt = finiteTimestamp(await store.get(KEY_LAST_SUCCESS_AT, 0));
  const rawSha = await store.get(KEY_LAST_PACKAGE_SHA256, '');
  const lastPackageSha256 = typeof rawSha === 'string' && /^[0-9a-f]{64}$/.test(rawSha) ? rawSha : '';
  const rawProvider = await store.get(KEY_LAST_PROVIDER_IDENTITY, '');
  const lastProviderIdentity = typeof rawProvider === 'string' && rawProvider.length > 0 ? rawProvider : undefined;
  const rawBusiness = await store.get(KEY_LAST_BUSINESS_DIGEST, '');
  const lastBusinessDigest = typeof rawBusiness === 'string' && /^[0-9a-f]{64}$/.test(rawBusiness) ? rawBusiness : undefined;
  const rawOriginals = await store.get(KEY_LAST_INCLUDE_ORIGINALS, '');
  const lastIncludeOriginals = typeof rawOriginals === 'boolean' ? rawOriginals : undefined;
  const rawArchiveName = await store.get(KEY_LAST_REMOTE_ARCHIVE_NAME, '');
  const lastRemoteArchiveName = typeof rawArchiveName === 'string' && isWebDavBackupFileName(rawArchiveName)
    ? rawArchiveName : undefined;
  const lastCleanupFailedCount = nonNegativeCount(await store.get(KEY_LAST_CLEANUP_FAILED_COUNT, 0));
  const lastMissingOriginalsCount = nonNegativeCount(await store.get(KEY_LAST_MISSING_ORIGINALS_COUNT, 0));
  const lastMissingOriginals = parseMissingOriginalsList(await store.get(KEY_LAST_MISSING_ORIGINALS, ''));
  const rawVerification = await store.get(KEY_LAST_ORIGINAL_VERIFICATION, '');
  const lastOriginalVerification = rawVerification === 'contentVerified' || rawVerification === 'metadataReused'
    ? rawVerification : undefined;
  return { frequency, lastAttemptAt, lastSuccessAt, lastPackageSha256,
    lastProviderIdentity, lastBusinessDigest, lastIncludeOriginals,
    lastRemoteArchiveName, lastCleanupFailedCount, lastMissingOriginalsCount,
    lastMissingOriginals, lastOriginalVerification };
}

export function readWebDavAutoBackupState(context: common.Context): Promise<WebDavAutoBackupState> {
  return withAutoBackupPreferences(context, readStateFromStore);
}

export function readWebDavAutoBackupPreferences(context: common.Context): Promise<WebDavAutoBackupPreferenceSnapshot> {
  return withAutoBackupPreferences(context, async (store: ReaderHostPreferencesStore): Promise<WebDavAutoBackupPreferenceSnapshot> => {
    const state = await readStateFromStore(store);
    const includeOriginals = (await store.get(KEY_INCLUDE_ORIGINALS, false)) === true;
    return { state, includeOriginals };
  });
}

export function setWebDavAutoBackupFrequency(
  context: common.Context,
  frequency: WebDavAutoBackupFrequency,
): Promise<void> {
  const normalized = normalizeWebDavAutoBackupFrequency(frequency);
  return withAutoBackupPreferences(context, async (store: ReaderHostPreferencesStore): Promise<void> => {
    await store.put(KEY_FREQUENCY, normalized);
    await store.flush();
    if (normalizeWebDavAutoBackupFrequency(await store.get(KEY_FREQUENCY, 'off')) !== normalized) {
      throw new Error('WEBDAV_AUTO_BACKUP_PREFERENCE_UNCONFIRMED');
    }
  });
}

export function readWebDavIncludeOriginals(context: common.Context): Promise<boolean> {
  return withAutoBackupPreferences(context, async (store: ReaderHostPreferencesStore): Promise<boolean> =>
    (await store.get(KEY_INCLUDE_ORIGINALS, false)) === true);
}

export function setWebDavIncludeOriginals(context: common.Context, enabled: boolean): Promise<void> {
  const normalized = enabled === true;
  return withAutoBackupPreferences(context, async (store: ReaderHostPreferencesStore): Promise<void> => {
    await store.put(KEY_INCLUDE_ORIGINALS, normalized);
    await store.flush();
    if ((await store.get(KEY_INCLUDE_ORIGINALS, false)) !== normalized) {
      throw new Error('WEBDAV_INCLUDE_ORIGINALS_PREFERENCE_UNCONFIRMED');
    }
  });
}

export function recordWebDavAutoBackupAttempt(context: common.Context, atMs: number,
  recorded?: (at: number) => void): Promise<void> {
  const timestamp = Math.max(0, Math.floor(atMs));
  return withAutoBackupPreferences(context, async (store: ReaderHostPreferencesStore): Promise<void> => {
    await store.put(KEY_LAST_ATTEMPT_AT, timestamp);
    recorded?.(timestamp);
    await store.flush();
  });
}

export function recordWebDavAutoBackupSuccess(
  context: common.Context,
  atMs: number,
  packageSha256: string,
  providerIdentity?: string,
  businessDigest?: string,
  includeOriginals?: boolean,
  metadata?: WebDavAutoBackupSuccessMetadata,
): Promise<void> {
  const ts = Math.max(0, Math.floor(atMs));
  return withAutoBackupPreferences(context, async (store: ReaderHostPreferencesStore): Promise<void> => {
    await store.put(KEY_LAST_ATTEMPT_AT, ts);
    await store.put(KEY_LAST_SUCCESS_AT, ts);
    if (/^[0-9a-f]{64}$/.test(packageSha256)) {
      await store.put(KEY_LAST_PACKAGE_SHA256, packageSha256);
    }
    if (typeof providerIdentity === 'string' && providerIdentity.length > 0) {
      await store.put(KEY_LAST_PROVIDER_IDENTITY, providerIdentity);
    }
    if (typeof businessDigest === 'string' && /^[0-9a-f]{64}$/.test(businessDigest)) {
      await store.put(KEY_LAST_BUSINESS_DIGEST, businessDigest);
    }
    if (typeof includeOriginals === 'boolean') {
      await store.put(KEY_LAST_INCLUDE_ORIGINALS, includeOriginals);
    }
    if (metadata !== undefined) {
      if (typeof metadata.remoteArchiveName === 'string' && isWebDavBackupFileName(metadata.remoteArchiveName)) {
        await store.put(KEY_LAST_REMOTE_ARCHIVE_NAME, metadata.remoteArchiveName);
      }
      if (metadata.missingOriginalsCount !== undefined) {
        await store.put(KEY_LAST_MISSING_ORIGINALS_COUNT, nonNegativeCount(metadata.missingOriginalsCount));
      }
      if (metadata.missingOriginals !== undefined) {
        await store.put(KEY_LAST_MISSING_ORIGINALS,
          JSON.stringify(metadata.missingOriginals.slice(0, MAX_PERSISTED_MISSING_ORIGINALS)));
      }
      await store.put(KEY_LAST_ORIGINAL_VERIFICATION, metadata.originalVerification ?? '');
    }
    await store.flush();
  });
}

export function recordWebDavAutoBackupCleanupStatus(context: common.Context, failedCount: number): Promise<void> {
  const normalized = nonNegativeCount(failedCount);
  return withAutoBackupPreferences(context, async (store: ReaderHostPreferencesStore): Promise<void> => {
    await store.put(KEY_LAST_CLEANUP_FAILED_COUNT, normalized);
    await store.flush();
  });
}
