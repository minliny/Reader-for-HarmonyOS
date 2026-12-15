import { common } from '@kit.AbilityKit';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostApplicationPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { openReaderApplicationPreferences, type ReaderHostPreferencesStore } from '../../../app/ReaderHostPreferences';
import {
  normalizeWebDavAutoBackupFrequency,
  type WebDavAutoBackupFrequency,
  type WebDavAutoBackupState,
} from './WebDavAutoBackupPolicy';

const STORE_NAME = 'reader_webdav_auto_backup_v1';
const preferenceLanes: Map<string, AsyncSerialLane> = new Map<string, AsyncSerialLane>();

function preferenceLaneKey(context: common.Context): string {
  const filesDir = typeof (context as { filesDir?: unknown } | undefined)?.filesDir === 'string'
    ? (context as { filesDir: string }).filesDir
    : '';
  return `${filesDir}\u0000${readerHostApplicationPreferencesName(STORE_NAME)}`;
}

function preferenceLaneFor(context: common.Context): AsyncSerialLane {
  const key = preferenceLaneKey(context);
  let lane = preferenceLanes.get(key);
  if (lane === undefined) {
    lane = new AsyncSerialLane();
    preferenceLanes.set(key, lane);
  }
  return lane;
}

function openAutoBackupPreferences(context: common.Context): Promise<ReaderHostPreferencesStore> {
  return openReaderApplicationPreferences(context, STORE_NAME);
}

function withAutoBackupPreferences<T>(
  context: common.Context,
  operation: (store: ReaderHostPreferencesStore) => Promise<T>,
): Promise<T> {
  return preferenceLaneFor(context).enqueue(async (): Promise<T> => {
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

export interface WebDavAutoBackupPreferenceSnapshot {
  state: WebDavAutoBackupState;
  includeOriginals: boolean;
}

function finiteTimestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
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
  return { frequency, lastAttemptAt, lastSuccessAt, lastPackageSha256,
    lastProviderIdentity, lastBusinessDigest, lastIncludeOriginals };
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
    await store.flush();
  });
}
