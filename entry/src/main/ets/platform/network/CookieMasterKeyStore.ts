import { hilog } from '@kit.PerformanceAnalysisKit';
import asset from '@ohos.security.asset';
import cryptoFramework from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import { errorMessageOf } from '../../common/ErrorMessage';
import type { ReaderPublicFixtureId } from '../../common/diagnostics/ReaderPublicFixtureScope';

const LOG_DOMAIN = 0x5244;
const LOG_TAG = 'Reader';
const MASTER_KEY_ALIAS = 'reader.aux.cookie.masterKey.v1';
const MASTER_KEY_BYTES = 32;
const HEX_ALPHABET = '0123456789abcdef';

const cachedMasterKeys = new Map<string, string>();
const pendingMasterKeys = new Map<string, Promise<string>>();
let testCookieMasterKeyProvider: ((scope: ReaderPublicFixtureId | null | undefined) => Promise<string> | string) | undefined;

/**
 * Test-only seam for host unit tests without native `@ohos.security.asset`.
 * Never enabled in production runtime paths.
 */
export function setTestCookieMasterKeyProvider(
  provider?: (scope: ReaderPublicFixtureId | null | undefined) => Promise<string> | string,
): void {
  testCookieMasterKeyProvider = provider;
  cachedMasterKeys.clear();
  pendingMasterKeys.clear();
}

function scopeKey(scope: ReaderPublicFixtureId | null | undefined): string {
  return scope === undefined || scope === null ? '__default__' : scope;
}

function scopedAliasBytes(scope: ReaderPublicFixtureId | null | undefined): Uint8Array {
  const alias = scope === undefined || scope === null
    ? MASTER_KEY_ALIAS
    : `reader.public-fixture.${scope}/${MASTER_KEY_ALIAS}`;
  return new util.TextEncoder('utf-8').encodeInto(alias);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    out += HEX_ALPHABET.charAt((byte >>> 4) & 0x0f);
    out += HEX_ALPHABET.charAt(byte & 0x0f);
  }
  return out;
}

function decodeStoredMasterKey(secret: Uint8Array): string | undefined {
  if (secret.length === MASTER_KEY_BYTES) {
    return bytesToHex(secret);
  }
  if (secret.length === MASTER_KEY_BYTES * 2) {
    try {
      const text = util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(secret).trim().toLowerCase();
      if (/^[0-9a-f]{64}$/.test(text)) {
        return text;
      }
    } catch (_) {
      // Non-UTF-8 secret of 64 bytes is treated as invalid rather than crashing startup.
    }
  }
  return undefined;
}

function assetErrorCode(error: unknown): number | null {
  if (error !== null && typeof error === 'object') {
    const code = (error as Record<string, unknown>)['code'];
    return typeof code === 'number' ? code : null;
  }
  return null;
}

async function generateRandomKeyBytes(): Promise<Uint8Array> {
  try {
    const random = cryptoFramework.createRandom();
    if (random !== undefined && typeof random.generateRandom === 'function') {
      const blob = await random.generateRandom(MASTER_KEY_BYTES);
      if (blob !== undefined && blob.data instanceof Uint8Array && blob.data.length === MASTER_KEY_BYTES) {
        return blob.data;
      }
    }
  } catch (error) {
    hilog.warn(LOG_DOMAIN, LOG_TAG, 'cryptoFramework random unavailable for cookie master key: %{private}s', errorMessageOf(error));
  }
  const bytes = new Uint8Array(MASTER_KEY_BYTES);
  const webCrypto = (globalThis as Record<string, unknown>)['crypto'] as { getRandomValues?: (arr: Uint8Array) => Uint8Array } | undefined;
  if (webCrypto !== undefined && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
    return bytes;
  }
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256) & 0xff;
  }
  return bytes;
}

async function queryAssetMasterKey(aliasBytes: Uint8Array): Promise<string | undefined> {
  const query = new Map<asset.Tag, asset.Value>();
  query.set(asset.Tag.ALIAS, aliasBytes);
  query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
  try {
    const records = await asset.query(query);
    if (records.length === 0) {
      return undefined;
    }
    const secret = records[0].get(asset.Tag.SECRET);
    if (secret instanceof Uint8Array) {
      return decodeStoredMasterKey(secret);
    }
    return undefined;
  } catch (error) {
    if (assetErrorCode(error) === asset.ErrorCode.NOT_FOUND) {
      return undefined;
    }
    throw error as Error;
  }
}

async function resolveMasterKeyHex(scope: ReaderPublicFixtureId | null | undefined): Promise<string> {
  if (testCookieMasterKeyProvider !== undefined) {
    return await testCookieMasterKeyProvider(scope);
  }
  const aliasBytes = scopedAliasBytes(scope);
  // Non-NOT_FOUND errors from queryAssetMasterKey must propagate so we never
  // fall back or open persistent cookie storage with an unpersisted key.
  const existing = await queryAssetMasterKey(aliasBytes);
  if (existing !== undefined) {
    return existing;
  }
  const generatedBytes = await generateRandomKeyBytes();
  const attrs = new Map<asset.Tag, asset.Value>();
  attrs.set(asset.Tag.ALIAS, aliasBytes);
  attrs.set(asset.Tag.SECRET, generatedBytes);
  attrs.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_POWERED_ON);
  attrs.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.THROW_ERROR);
  try {
    await asset.add(attrs);
    return bytesToHex(generatedBytes);
  } catch (addError) {
    // Handle concurrent first-run creation by re-querying; if persistence still
    // failed and no key is stored, fail closed rather than returning an
    // unpersisted ephemeral random key to persistent device_aux.db startup.
    try {
      const raced = await queryAssetMasterKey(aliasBytes);
      if (raced !== undefined) {
        return raced;
      }
    } catch (requeryError) {
      hilog.error(LOG_DOMAIN, LOG_TAG, 'AssetStore cookie master key re-query failed: %{private}s', errorMessageOf(requeryError));
      throw requeryError as Error;
    }
    hilog.error(LOG_DOMAIN, LOG_TAG, 'AssetStore cookie master key add failed: %{private}s', errorMessageOf(addError));
    throw addError as Error;
  }
}

/**
 * Loads or generates the single 32-byte (64-hex) master key used by Core
 * `device_aux.db` AES-256-GCM cookie encryption, retained in AssetStore.
 */
export async function loadOrCreateCookieMasterKeyHex(scope: ReaderPublicFixtureId | null | undefined): Promise<string> {
  const key = scopeKey(scope);
  const cached = cachedMasterKeys.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const existingTask = pendingMasterKeys.get(key);
  if (existingTask !== undefined) {
    return existingTask;
  }
  const task = resolveMasterKeyHex(scope).then((resolved: string): string => {
    cachedMasterKeys.set(key, resolved);
    pendingMasterKeys.delete(key);
    return resolved;
  }, (error: Error): never => {
    pendingMasterKeys.delete(key);
    throw error;
  });
  pendingMasterKeys.set(key, task);
  return task;
}
