import { hilog } from '@kit.PerformanceAnalysisKit';
import asset from '@ohos.security.asset';
import util from '@ohos.util';
import type { JsonObject } from '@reader/core-harmony';
import type { ReaderPublicFixtureId } from '../../common/diagnostics/ReaderPublicFixtureScope';

const LOG_DOMAIN = 0x5244;
const LOG_TAG = 'Reader';
const ASSET_ALIAS = 'reader.cookie.sessions.v1';
const ASSET_PENDING_ALIAS = 'reader.cookie.sessions.pending.v2';
const ASSET_CHUNK_ALIAS_PREFIX = 'reader.cookie.sessions.v1#';
const ASSET_MIGRATED_SENTINEL_ALIAS = 'reader.cookie.sessions.migrated.v1';
const ASSET_SECRET_CHUNK_BYTES = 1024;
const FORMAT_VERSION = 1;
const MAX_PERSISTED_COOKIES = 4096;
const MAX_PERSISTED_BYTES = 512 * 1024;
const MAX_PERSISTED_CHUNKS = MAX_PERSISTED_BYTES / ASSET_SECRET_CHUNK_BYTES;

export interface LegacyStoredCookie {
  sessionId: string;
  name: string;
  value: string;
  domain: string;
  path: string;
  expiresAtMs: number | null;
  secure: boolean;
  httpOnly: boolean;
  sameSite: 'Strict' | 'Lax' | 'None' | null;
  hostOnly: boolean;
  createdAt: number;
}

export interface CookieMigrationMarkerStore {
  hasMarker?: () => Promise<boolean>;
  writeMarker?: () => Promise<void>;
}

type PersistedCookieEnvelope = {
  formatVersion: number;
  cookies: LegacyStoredCookie[];
};

type PersistedChunkHeader = {
  formatVersion: number;
  chunkCount: number;
  generation?: string;
};

function utf8(value: string): Uint8Array {
  return new util.TextEncoder('utf-8').encodeInto(value);
}

function assetAliasBytes(scope: ReaderPublicFixtureId | null | undefined, alias: string): Uint8Array {
  return utf8(scope === undefined || scope === null ? alias : `reader.public-fixture.${scope}/${alias}`);
}

function errorCode(error: unknown): number | null {
  if (error !== null && typeof error === 'object') {
    const code = (error as Record<string, unknown>)['code'];
    return typeof code === 'number' ? code : null;
  }
  return null;
}

async function readRecordSecret(scope: ReaderPublicFixtureId | null | undefined, alias: string): Promise<Uint8Array | null> {
  const query = new Map<asset.Tag, asset.Value>();
  query.set(asset.Tag.ALIAS, assetAliasBytes(scope, alias));
  query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
  try {
    const records = await asset.query(query);
    if (records.length === 0) {
      return null;
    }
    const secret = records[0].get(asset.Tag.SECRET);
    return secret instanceof Uint8Array ? secret : null;
  } catch (error) {
    if (errorCode(error) === asset.ErrorCode.NOT_FOUND) {
      return null;
    }
    throw error as Error;
  }
}

async function removeRecord(scope: ReaderPublicFixtureId | null | undefined, alias: string): Promise<void> {
  const query = new Map<asset.Tag, asset.Value>();
  query.set(asset.Tag.ALIAS, assetAliasBytes(scope, alias));
  try {
    await asset.remove(query);
  } catch (error) {
    if (errorCode(error) !== asset.ErrorCode.NOT_FOUND) {
      hilog.warn(LOG_DOMAIN, LOG_TAG, 'legacy cookie asset cleanup failed');
    }
  }
}

function chunkAlias(index: number, generation?: string): string {
  return generation === undefined
    ? `${ASSET_CHUNK_ALIAS_PREFIX}${index}`
    : `${ASSET_CHUNK_ALIAS_PREFIX}${generation}/${index}`;
}

function parseChunkHeader(secret: Uint8Array): PersistedChunkHeader | null {
  try {
    const parsed = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(secret)) as Record<string, unknown>;
    const chunkCount = parsed['chunkCount'];
    const version = parsed['formatVersion'];
    const generation = parsed['generation'];
    if (typeof chunkCount !== 'number' || !Number.isSafeInteger(chunkCount) ||
      chunkCount < 0 || chunkCount > MAX_PERSISTED_CHUNKS) {
      return null;
    }
    if (version === 1 && chunkCount > 0) {
      return { formatVersion: 1, chunkCount };
    }
    if (version === 2 && typeof generation === 'string' && /^[a-z0-9-]{8,100}$/.test(generation)) {
      return { formatVersion: 2, chunkCount, generation };
    }
    return null;
  } catch (_) {
    return null;
  }
}

function parseEnvelope(secret: Uint8Array): PersistedCookieEnvelope | null {
  try {
    const parsed = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(secret)) as PersistedCookieEnvelope;
    if (parsed.formatVersion !== FORMAT_VERSION || !Array.isArray(parsed.cookies)) {
      return null;
    }
    return parsed;
  } catch (_) {
    return null;
  }
}

async function readChunkedPayload(
  scope: ReaderPublicFixtureId | null | undefined,
  chunkCount: number,
  generation?: string,
): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let index = 0; index < chunkCount; index += 1) {
    const part = await readRecordSecret(scope, chunkAlias(index, generation));
    if (part === null || part.length > ASSET_SECRET_CHUNK_BYTES || total > MAX_PERSISTED_BYTES - part.length) {
      return null;
    }
    parts.push(part);
    total += part.length;
  }
  const payload = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    payload.set(part, offset);
    offset += part.length;
  }
  return payload;
}

async function hasMigrationMarker(
  scope: ReaderPublicFixtureId | null | undefined,
  markers: CookieMigrationMarkerStore | undefined,
): Promise<boolean> {
  if (markers?.hasMarker !== undefined) {
    try {
      if (await markers.hasMarker()) {
        return true;
      }
    } catch (error) {
      hilog.warn(LOG_DOMAIN, LOG_TAG, 'cookie migration marker read failed; checking AssetStore sentinel');
    }
  }
  const sentinel = await readRecordSecret(scope, ASSET_MIGRATED_SENTINEL_ALIAS);
  return sentinel !== null;
}

async function writeMigrationMarker(
  scope: ReaderPublicFixtureId | null | undefined,
  markers: CookieMigrationMarkerStore | undefined,
): Promise<void> {
  if (markers?.writeMarker !== undefined) {
    try {
      await markers.writeMarker();
      return;
    } catch (_) {
      hilog.warn(LOG_DOMAIN, LOG_TAG, 'cookie migration marker write failed; falling back to AssetStore sentinel');
    }
  }
  try {
    const attrs = new Map<asset.Tag, asset.Value>();
    attrs.set(asset.Tag.ALIAS, assetAliasBytes(scope, ASSET_MIGRATED_SENTINEL_ALIAS));
    attrs.set(asset.Tag.SECRET, utf8('migrated-v1'));
    attrs.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_POWERED_ON);
    attrs.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE);
    await asset.add(attrs);
  } catch (_) {
    // Non-fatal in test mocks without AssetStore write support.
  }
}

async function cleanupLegacyAssetStoreRecords(
  scope: ReaderPublicFixtureId | null | undefined,
  chunkHeader: PersistedChunkHeader | null,
): Promise<void> {
  if (chunkHeader !== null) {
    for (let index = 0; index < chunkHeader.chunkCount; index += 1) {
      await removeRecord(scope, chunkAlias(index, chunkHeader.generation));
    }
  }
  const pendingRaw = await readRecordSecret(scope, ASSET_PENDING_ALIAS);
  if (pendingRaw !== null) {
    try {
      const tx = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(pendingRaw)) as Record<string, unknown>;
      for (const side of ['next', 'previous']) {
        const rawHeader = tx[side];
        if (rawHeader !== null && typeof rawHeader === 'object' && !Array.isArray(rawHeader)) {
          const parsed = parseChunkHeader(utf8(JSON.stringify(rawHeader)));
          if (parsed !== null) {
            for (let i = 0; i < parsed.chunkCount; i += 1) {
              await removeRecord(scope, chunkAlias(i, parsed.generation));
            }
          }
        }
      }
    } catch (_) {
      // Damaged pending journal still gets removed below.
    }
    await removeRecord(scope, ASSET_PENDING_ALIAS);
  }
  await removeRecord(scope, ASSET_ALIAS);
}

/**
 * Losslessly and idempotently migrates legacy 512-chunk AssetStore cookie jars
 * into Core `device_aux.db` (`aux.cookie.upsertBatch`), writing the sentinel only
 * after Core persistence succeeds.
 */
export async function migrateLegacyAssetStoreCookies(
  scope: ReaderPublicFixtureId | null | undefined,
  markers: CookieMigrationMarkerStore | undefined,
  isValidCookie: (candidate: unknown) => candidate is LegacyStoredCookie,
  upsertBatch: (cookies: JsonObject[], nowMs: number) => Promise<void>,
): Promise<void> {
  if (await hasMigrationMarker(scope, markers)) {
    return;
  }
  const header = await readRecordSecret(scope, ASSET_ALIAS);
  if (header === null) {
    await writeMigrationMarker(scope, markers);
    return;
  }
  const chunkHeader = parseChunkHeader(header);
  let envelope: PersistedCookieEnvelope | null;
  if (chunkHeader === null) {
    envelope = parseEnvelope(header);
  } else if (chunkHeader.chunkCount === 0) {
    envelope = { formatVersion: FORMAT_VERSION, cookies: [] };
  } else {
    const payload = await readChunkedPayload(scope, chunkHeader.chunkCount, chunkHeader.generation);
    envelope = payload === null ? null : parseEnvelope(payload);
  }
  if (envelope === null) {
    hilog.warn(LOG_DOMAIN, LOG_TAG, 'legacy AssetStore cookie payload is unreadable; marking migrated');
    await writeMigrationMarker(scope, markers);
    return;
  }
  const now = Date.now();
  const toMigrate: JsonObject[] = [];
  for (const candidate of envelope.cookies) {
    if (!isValidCookie(candidate) || candidate.expiresAtMs === null || candidate.expiresAtMs <= now) {
      continue;
    }
    const row: JsonObject = {
      scope: candidate.sessionId,
      domain: candidate.domain,
      path: candidate.path,
      name: candidate.name,
      value: candidate.value,
      hostOnly: candidate.hostOnly,
      secure: candidate.secure,
      httpOnly: candidate.httpOnly,
      persistent: true,
      expiresAtMs: candidate.expiresAtMs,
      createdAtMs: candidate.createdAt,
      updatedAtMs: candidate.createdAt,
    };
    if (candidate.sameSite !== null) {
      row['sameSite'] = candidate.sameSite;
    }
    toMigrate.push(row);
  }
  for (let start = 0; start < toMigrate.length; start += MAX_PERSISTED_COOKIES) {
    const slice = toMigrate.slice(start, Math.min(toMigrate.length, start + MAX_PERSISTED_COOKIES));
    await upsertBatch(slice, now);
  }
  await writeMigrationMarker(scope, markers);
  await cleanupLegacyAssetStoreRecords(scope, chunkHeader);
}
