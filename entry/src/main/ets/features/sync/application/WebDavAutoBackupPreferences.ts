import { common } from '@kit.AbilityKit';
import preferences from '@ohos.data.preferences';
import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import {
  normalizeWebDavAutoBackupFrequency,
  type WebDavAutoBackupFrequency,
  type WebDavAutoBackupState,
} from './WebDavAutoBackupPolicy';

const STORE_NAME = 'reader_webdav_auto_backup_v1';

async function openAutoBackupPreferences(context: common.Context): Promise<preferences.Preferences> {
  const filesDir = (context as { filesDir?: string }).filesDir;
  const scopedName = typeof filesDir === 'string' && filesDir.length > 0 ? readerHostPreferencesName(filesDir, STORE_NAME) : STORE_NAME;
  return preferences.getPreferences(context, scopedName);
}
const KEY_FREQUENCY = 'frequency';
const KEY_INCLUDE_ORIGINALS = 'include_originals';
const KEY_LAST_ATTEMPT_AT = 'last_attempt_at';
const KEY_LAST_SUCCESS_AT = 'last_success_at';
const KEY_LAST_PACKAGE_SHA256 = 'last_package_sha256';
const KEY_LAST_PROVIDER_IDENTITY = 'last_provider_identity';
const KEY_LAST_BUSINESS_DIGEST = 'last_business_digest';
const KEY_LAST_INCLUDE_ORIGINALS = 'last_include_originals';

function finiteTimestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export async function readWebDavAutoBackupState(context: common.Context): Promise<WebDavAutoBackupState> {
  const store = await openAutoBackupPreferences(context);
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

export async function setWebDavAutoBackupFrequency(
  context: common.Context,
  frequency: WebDavAutoBackupFrequency,
): Promise<void> {
  const normalized = normalizeWebDavAutoBackupFrequency(frequency);
  const store = await openAutoBackupPreferences(context);
  await store.put(KEY_FREQUENCY, normalized);
  await store.flush();
  if (normalizeWebDavAutoBackupFrequency(await store.get(KEY_FREQUENCY, 'off')) !== normalized) {
    throw new Error('WEBDAV_AUTO_BACKUP_PREFERENCE_UNCONFIRMED');
  }
}

export async function readWebDavIncludeOriginals(context: common.Context): Promise<boolean> {
  const store = await openAutoBackupPreferences(context);
  return (await store.get(KEY_INCLUDE_ORIGINALS, false)) === true;
}

export async function setWebDavIncludeOriginals(context: common.Context, enabled: boolean): Promise<void> {
  const normalized = enabled === true;
  const store = await openAutoBackupPreferences(context);
  await store.put(KEY_INCLUDE_ORIGINALS, normalized);
  await store.flush();
  if ((await store.get(KEY_INCLUDE_ORIGINALS, false)) !== normalized) {
    throw new Error('WEBDAV_INCLUDE_ORIGINALS_PREFERENCE_UNCONFIRMED');
  }
}

export async function recordWebDavAutoBackupAttempt(context: common.Context, atMs: number): Promise<void> {
  const store = await openAutoBackupPreferences(context);
  await store.put(KEY_LAST_ATTEMPT_AT, Math.max(0, Math.floor(atMs)));
  await store.flush();
}

export async function recordWebDavAutoBackupSuccess(
  context: common.Context,
  atMs: number,
  packageSha256: string,
  providerIdentity?: string,
  businessDigest?: string,
  includeOriginals?: boolean,
): Promise<void> {
  const store = await openAutoBackupPreferences(context);
  const ts = Math.max(0, Math.floor(atMs));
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
}
