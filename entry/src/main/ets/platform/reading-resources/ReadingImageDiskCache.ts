import type common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import statfs from '@ohos.file.statvfs';
import util from '@ohos.util';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import { readerHostFilesDirectory } from '../../common/diagnostics/ReaderPublicFixtureScope';
import { ReadingOfflineMaterializationError } from '../contracts/ReadingOfflineContract';
import { sha256Bytes, sha256Text } from './ReadingContentSha256';
import { canonicalReadingImageBaseUrl } from '../../common/ReadingImageIdentity';
import type { ReadingGatewayImageCacheIdentity, ReadingGatewayImageChapterIdentity, ReadingImageClearScope } from '../../common/reading/ReadingFlowTypes';

export { sha256Bytes, sha256Text } from './ReadingContentSha256';

const MIB = 1024 * 1024;
export const MAX_READING_IMAGE_BYTES = 16 * MIB;
const NO_ENTRY = 13900002;
const NO_SPACE = 13900025;
const SHA = /^[0-9a-f]{64}$/;
const TEXT_OWNER = 'reader-text-images-v2';

export type MangaStorageScope = { sourceId: string; bookId: string; };
export type MangaStorageChapter = MangaStorageScope & { chapterId: string; contentVersion: string; };
export type MangaStorageClass = 'cache' | 'download' | 'protected' | 'unknown' | 'missing';
export type MangaStorageReason = 'expiry' | 'capacity' | 'clear';
export type MangaStorageCleanup = { deletedBytes: number; deletedFiles: number; };
export type MangaStorageGrant = MangaStorageChapter & { grantToken: string; };
export type MangaExpiryGuard = { nowSeconds: number; ttlSeconds: number; };
export interface MangaStorageAuthority {
  classify(chapter: MangaStorageChapter): Promise<MangaStorageClass>;
  classifyBatch?(chapters: MangaStorageChapter[]): Promise<MangaStorageClass[]>;
  candidates(reason: MangaStorageReason, scope?: MangaStorageScope, expiry?: MangaExpiryGuard): Promise<MangaStorageChapter[]>;
  claim(chapter: MangaStorageChapter, expiry?: MangaExpiryGuard): Promise<MangaStorageGrant | undefined>;
  complete(grant: MangaStorageGrant, removed: boolean): Promise<void>;
  pending(): Promise<MangaStorageGrant[]>;
}
export type MangaExternalFile = { path: string; owners: MangaStorageChapter[]; live: boolean; };
export interface MangaExternalStorage {
  inventory(): Promise<MangaExternalFile[]>;
  remove(grant: MangaStorageGrant, files: MangaExternalFile[]): Promise<boolean>;
  clearOrphans?(current?: () => boolean): Promise<number>;
}
export interface MangaWriteReservation { release(): void; }
export type SharedDownloadStoragePolicy = { capacityBytes: number; expiryDays: number; };
export type ReadingTextStorageChapter = MangaStorageScope & { chapterIndex: number; };
export interface ReadingStorageLimits { capacityBytes?: number; expiryDays: number; }
export type ReadingImageCleanupFile = { path: string; physicalKey: string; size: number; mtime: string;
  textOwner?: ReadingTextStorageChapter; };
export type ReadingInventoryFile = MangaExternalFile & ReadingImageCleanupFile & { external: boolean; identityCorrupt?: boolean; };
export type ReadingImageCleanupInventory = { files: ReadingImageCleanupFile[]; };
export interface ReadingImageStorageSnapshot { files: ReadingInventoryFile[]; writeRevision: number; }
export interface ReadingImageStorageFacts {
  physicalFiles: ReadingInventoryFile[][];
  availableBytes: number;
  mangaClass: (owner: MangaStorageChapter) => MangaStorageClass | undefined;
}

export interface ReadingImageFreeSpaceProbe {
  getFreeBytes(path: string): Promise<number>;
  getTotalBytes?(path: string): Promise<number | undefined>;
}

class HarmonyReadingImageFreeSpaceProbe implements ReadingImageFreeSpaceProbe {
  async getFreeBytes(path: string): Promise<number> {
    return statfs.getFreeSize(path);
  }
  async getTotalBytes(path: string): Promise<number | undefined> {
    return statfs.getTotalSize?.(path);
  }
}

export type MangaStorageCapacity = {
  freeBytes: number;
  totalBytes: number | undefined;
  systemReserveBytes: number;
  cacheBudgetBytes: number;
};

type CachePriority = { priority?: 'foreground' | 'background'; };
export type ReadingImageCacheIdentity = ReadingGatewayImageCacheIdentity & CachePriority;
export type ReadingImageChapterIdentity = ReadingGatewayImageChapterIdentity & CachePriority;

/** One canonical identity form shared by projection, requests, and disk keys. */
type Manifest = ReadingImageChapterIdentity & {
  formatVersion: number; resourceHashes: string[]; completedAt?: number;
  manga?: boolean; mangaCacheProfile?: string; cacheOwner?: string; resourceDigests?: Record<string, string>;
};

export type AtomicPayloadMetadata = boolean | 'text-manifest';

export type MangaAtomicPayloadReader = (path: string, expectedBytes: number, maximumBytes: number,
  current: () => boolean, metadata?: AtomicPayloadMetadata) => Promise<Uint8Array>;

// ETS owns the official Concurrent worker for reading-cache images and manifests.
// The Ability installs this typed port before Runtime creation. The binding
// captures no Ability context and stays bound for the process.
let mangaAtomicPayloadReader: MangaAtomicPayloadReader | undefined;

export function bindMangaAtomicPayloadReader(reader: MangaAtomicPayloadReader): void {
  if (mangaAtomicPayloadReader !== undefined && mangaAtomicPayloadReader !== reader)
    throw new Error('MANGA_ATOMIC_READER_ALREADY_INSTALLED');
  mangaAtomicPayloadReader = reader;
}


export function ensureDirectory(path: string): Promise<void> {
  return fileIo.mkdir(path, true).catch(async (error: Error): Promise<void> => {
    if (!(await statIfPresent(path))?.isDirectory()) throw error;
  });
}
export async function statIfPresent(path: string): Promise<fileIo.Stat | undefined> {
  try { return await fileIo.stat(path); }
  catch (error) {
    if ((error as Error & { code?: number }).code === NO_ENTRY || (error as Error).message === 'ENOENT') return undefined;
    throw error;
  }
}
export async function unlinkIfPresent(path: string): Promise<void> {
  try { await fileIo.unlink(path); }
  catch (error) {
    if ((error as Error & { code?: number }).code !== NO_ENTRY && await statIfPresent(path) !== undefined) throw error;
  }
}
export function assertOperationCurrent(current?: () => boolean): void {
  if (current?.() === false) throw new Error('MANGA_RESOURCE_CANCELLED');
}
export async function readBounded(path: string, maximum: number, current: () => boolean,
  metadata: AtomicPayloadMetadata = false): Promise<Uint8Array | undefined> {
  assertOperationCurrent(current);
  const stat = await statIfPresent(path);
  if (stat === undefined || !stat.isFile() || stat.size < 1 || stat.size > maximum) return undefined;
  if (mangaAtomicPayloadReader === undefined) throw new Error('MANGA_ATOMIC_READER_UNAVAILABLE');
  return mangaAtomicPayloadReader(path, stat.size, metadata === 'text-manifest' ? stat.size : maximum, current, metadata);
}
export async function publishBytes(path: string, temporary: string, bytes: Uint8Array, current: () => boolean): Promise<void> {
  assertOperationCurrent(current);
  try {
    const file = await fileIo.open(temporary, fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
    try {
      for (let offset = 0; offset < bytes.length;) {
        assertOperationCurrent(current);
        const chunk = bytes.slice(offset, Math.min(offset + MIB, bytes.length));
        const wrote = await fileIo.write(file.fd, chunk.buffer);
        if (!Number.isSafeInteger(wrote) || wrote < 1 || wrote > chunk.length) throw new Error('READING_IMAGE_SHORT_WRITE');
        offset += wrote;
      }
      await fileIo.fsync(file.fd);
    } finally { await fileIo.close(file); }
    assertOperationCurrent(current);
    await fileIo.rename(temporary, path);
  } catch (error) {
    await unlinkIfPresent(temporary).catch((): void => {});
    if ((error as Error & { code?: number }).code === NO_SPACE)
      throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
    throw error;
  }
}

function pair(value: MangaStorageScope): string { return JSON.stringify([value.sourceId, value.bookId]); }
function ownerKey(value: MangaStorageChapter): string {
  return JSON.stringify([value.sourceId, value.bookId, value.chapterId, value.contentVersion]);
}
function sameBook(value: MangaStorageScope, scope?: MangaStorageScope): boolean {
  return scope === undefined || (value.sourceId === scope.sourceId && value.bookId === scope.bookId);
}
function mangaOwner(value: ReadingImageChapterIdentity): MangaStorageChapter | undefined {
  if (value.mangaDecodeRevision === undefined || value.chapterId === undefined) return undefined;
  return { sourceId: value.sourceId, bookId: value.bookId, chapterId: value.chapterId, contentVersion: value.contentVersion };
}
function profile(revision?: string): string | undefined {
  if (revision === 'bytes-v1') return 'script-bgra-v2';
  if (revision === undefined || revision === 'identity-v1') return undefined;
  throw new Error('MANGA_CACHE_PROFILE_REQUIRED');
}
function manifestFile(revision?: string): string {
  return profile(revision) === undefined ? 'manifest.json' : 'manifest-script-bgra-v2.json';
}
function matches(record: Manifest, value: ReadingImageChapterIdentity): boolean {
  return sameBook(record, value) && record.contentVersion === value.contentVersion &&
    (record.manga === true ? record.chapterId === value.chapterId : record.chapterIndex === value.chapterIndex);
}
function resourceHash(value: ReadingImageCacheIdentity, legacy: boolean = false): Promise<string> {
  if (value.resourceRef !== undefined) {
    const version = legacy ? undefined : profile(value.mangaDecodeRevision);
    return sha256Text(JSON.stringify(version === undefined ? ['manga-resource-v1', value.contentVersion, value.resourceRef] :
      ['manga-resource-v2', version, value.contentVersion, value.resourceRef]));
  }
  const base = canonicalReadingImageBaseUrl(value.baseUrl) ?? '';
  return sha256Text(legacy ? `${value.contentVersion}\u0000${value.imageUrl}\u0000${base}` :
    JSON.stringify([value.contentVersion, value.imageUrl, base]));
}
function tags(value: ReadingImageChapterIdentity, hashes: string[], owner?: MangaStorageChapter, digests?: Record<string, string>): Manifest {
  return { formatVersion: 2, sourceId: value.sourceId, bookId: value.bookId, chapterIndex: value.chapterIndex,
    chapterId: owner?.chapterId, contentVersion: value.contentVersion, manga: owner === undefined ? undefined : true,
    mangaCacheProfile: profile(value.mangaDecodeRevision), cacheOwner: owner === undefined ? TEXT_OWNER : undefined,
    resourceHashes: hashes, resourceDigests: digests, completedAt: Date.now() };
}
interface CacheAddress { folder: string; ordinal: string; legacy: string; marker: string; owner?: MangaStorageChapter; }
type ImagePriority = 'foreground' | 'background';

/** The same two lanes own both reads and atomic publications for a book. */
export class ReadingImageDiskCache {
  private readonly root: string;
  private readonly volume: string;
  private readonly freeSpace: ReadingImageFreeSpaceProbe;
  private readonly lanes: AsyncSerialLane[] = [new AsyncSerialLane(), new AsyncSerialLane()];
  private readonly grants: AsyncSerialLane = new AsyncSerialLane();
  private readonly epochs: Map<string, number> = new Map<string, number>();
  private readonly pins: Map<string, number> = new Map<string, number>();
  private readonly pending: Map<string, MangaStorageGrant | null> = new Map<string, MangaStorageGrant | null>();
  private readonly busy: Map<string, number> = new Map<string, number>();
  private authority: MangaStorageAuthority | undefined;
  private display: MangaExternalStorage | undefined;
  private authorityReady: Promise<void> | undefined;
  private limits: () => Promise<ReadingStorageLimits> = async (): Promise<ReadingStorageLimits> => ({ expiryDays: 7 });
  private serial: number = 0;
  private revision: number = 0;
  private restoreEpoch: number = 0;
  private restoring: number = 0;
  private restoreBlocked: boolean = false;
  private reserved: number = 0;
  private cachedReserved: number = 0;
  private closed: boolean = false;
  private cachedInventory: Map<string, ReadingInventoryFile> | undefined;
  private externalInventoryDirty: boolean = true;
  private readonly cachedClasses: Map<string, MangaStorageClass> = new Map<string, MangaStorageClass>();
  private readonly usable = (): boolean => !this.closed && this.restoring === 0;
  private readonly mangaUsable = (): boolean => this.usable() && !this.restoreBlocked;

  constructor(context: common.UIAbilityContext, probe: ReadingImageFreeSpaceProbe = new HarmonyReadingImageFreeSpaceProbe()) {
    this.volume = readerHostFilesDirectory(context.filesDir);
    this.root = `${this.volume}/reader-offline`;
    this.freeSpace = probe;
  }
  private invalidateLedger(clearClasses: boolean = false): void {
    this.cachedInventory = undefined;
    this.externalInventoryDirty = true;
    if (clearClasses) this.cachedClasses.clear();
  }
  invalidateMangaClassifications(scope?: MangaStorageScope & { chapterId?: string }): void {
    if (scope === undefined) {
      this.cachedClasses.clear();
      return;
    }
    for (const key of Array.from(this.cachedClasses.keys())) {
      const parsed = JSON.parse(key) as [string, string, string, string];
      if (parsed[0] === scope.sourceId && parsed[1] === scope.bookId &&
        (scope.chapterId === undefined || parsed[2] === scope.chapterId)) {
        this.cachedClasses.delete(key);
      }
    }
  }
  close(): void { this.closed = true; this.revision++; this.invalidateLedger(true); }
  setMangaStorageAuthority(authority: MangaStorageAuthority): void {
    this.authority = authority;
    this.authorityReady = undefined;
    this.invalidateLedger(true);
  }
  setMangaExternalStorage(display: MangaExternalStorage): void {
    this.display = display;
    this.revision++;
    this.externalInventoryDirty = true;
  }
  recordMangaDisplayPublication(): void {
    this.revision++;
    this.externalInventoryDirty = true;
  }
  setStorageLimits(read: () => Promise<ReadingStorageLimits>): void { this.limits = read; }

  captureValidity(sourceId: string, bookId: string, current?: () => boolean): () => boolean {
    const key = pair({ sourceId, bookId }), epoch = this.epochs.get(key), restore = this.restoreEpoch;
    return (): boolean => this.usable() && this.epochs.get(key) === epoch && this.restoreEpoch === restore && current?.() !== false;
  }
  private async onBook<T>(scope: MangaStorageScope, work: () => Promise<T>): Promise<T> {
    const key = pair(scope);
    let slot = 0;
    for (let i = 0; i < key.length; i++) slot = (slot + key.charCodeAt(i)) % this.lanes.length;
    this.busy.set(key, (this.busy.get(key) ?? 0) + 1);
    try { return await this.lanes[slot].enqueue(work); }
    finally {
      const count = (this.busy.get(key) ?? 1) - 1;
      if (count === 0) this.busy.delete(key); else this.busy.set(key, count);
    }
  }
  private async bookRoots(scope: MangaStorageScope): Promise<string[]> {
    const legacy = await sha256Text(`${scope.sourceId}\u0000${scope.bookId}`);
    return [`${this.root}/images-v1/${legacy}`, `${this.root}/images-v2/${await sha256Text(pair(scope))}`];
  }
  private async address(value: ReadingImageChapterIdentity): Promise<CacheAddress> {
    if (!Number.isSafeInteger(value.chapterIndex) || value.chapterIndex < 0 ||
      ![value.sourceId, value.bookId, value.contentVersion].every(part => typeof part === 'string' && part.trim()))
      throw new Error('READING_IMAGE_IDENTITY_INVALID');
    profile(value.mangaDecodeRevision);
    const key = await sha256Text(pair(value)), root = `${this.root}/images-v2`, version = await sha256Text(value.contentVersion);
    const ordinal = `${root}/${key}/${value.chapterIndex}/${version}`, owner = mangaOwner(value);
    const legacy = `${this.root}/images-v1/${await sha256Text(`${value.sourceId}\u0000${value.bookId}`)}/${value.chapterIndex}`;
    return { folder: owner === undefined ? ordinal : `${root}/${key}/.manga/${await sha256Text(owner.chapterId)}/${version}`,
      ordinal, legacy, marker: `${root}/.clear/${key}.pending`, owner };
  }
  private async owned<T>(identity: ReadingImageChapterIdentity, current: () => boolean,
    work: (location: CacheAddress) => Promise<T>): Promise<T> {
    const address = await this.address(identity);
    if (address.owner !== undefined) await this.readPending();
    const release = address.owner === undefined ? undefined : this.pinMangaChapter(address.owner);
    try {
      return await this.onBook(identity, async (): Promise<T> => {
        assertOperationCurrent(current);
        await this.finishClears(identity, address.marker);
        assertOperationCurrent(current);
        return work(address);
      });
    } finally { release?.(); }
  }
  private async write(path: string, data: Uint8Array, current: () => boolean,
    meta?: { owners?: MangaStorageChapter[]; textOwner?: ReadingTextStorageChapter }): Promise<void> {
    this.revision++;
    try {
      await ensureDirectory(path.slice(0, path.lastIndexOf('/')));
      await publishBytes(path, `${path}.tmp-${++this.serial}`, data, current);
      await this.recordWrittenFile(path, meta);
    } finally { this.revision++; }
  }
  private async recordWrittenFile(path: string,
    meta?: { owners?: MangaStorageChapter[]; textOwner?: ReadingTextStorageChapter }): Promise<void> {
    if (this.cachedInventory === undefined) return;
    const stat = await statIfPresent(path);
    if (stat?.isFile() !== true) return;
    this.cachedInventory.set(path, {
      path,
      owners: meta?.owners ?? [],
      external: false,
      textOwner: meta?.textOwner,
      identityCorrupt: false,
      live: false,
      physicalKey: this.physicalKey(stat),
      mtime: String(stat.mtimeNs),
      size: stat.size,
    });
  }
  private writeJson(path: string, payload: object, current: () => boolean,
    meta?: { owners?: MangaStorageChapter[]; textOwner?: ReadingTextStorageChapter }): Promise<void> {
    return this.write(path, new util.TextEncoder().encodeInto(JSON.stringify(payload)), current, meta);
  }
  private async json<T>(path: string, current: () => boolean, text: boolean = false): Promise<T | undefined> {
    const bytes = await readBounded(path, text ? 64 * MIB : 2 * MIB, current, text ? 'text-manifest' : true);
    if (bytes === undefined) return undefined;
    try {
      const parsed = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes)) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
      return parsed as T;
    } catch (_) {
      return undefined;
    }
  }
  private async manifest(path: string, current: () => boolean, text: boolean): Promise<Manifest | undefined> {
    const row = await this.json<Manifest>(path, current, text);
    return row !== undefined && typeof row === 'object' && row !== null && !Array.isArray(row) &&
      (row.formatVersion === 1 || row.formatVersion === 2) && typeof row.sourceId === 'string' &&
      typeof row.bookId === 'string' && typeof row.contentVersion === 'string' && Number.isSafeInteger(row.chapterIndex) &&
      row.chapterIndex >= 0 && Array.isArray(row.resourceHashes) && row.resourceHashes.every(hash => SHA.test(hash)) ? row : undefined;
  }
  private async verified(path: string, digest: string | undefined, current: () => boolean): Promise<Uint8Array | undefined> {
    const bytes = await readBounded(path, MAX_READING_IMAGE_BYTES, current);
    if (bytes !== undefined && (digest === undefined || !SHA.test(digest) || await sha256Bytes(bytes) !== digest))
      throw new Error('MANGA_CACHE_RESOURCE_CORRUPT');
    assertOperationCurrent(current);
    return bytes;
  }

  async loadResource(identity: ReadingImageCacheIdentity, current: () => boolean = this.captureValidity(identity.sourceId, identity.bookId),
    forDownload: boolean = false): Promise<Uint8Array | undefined> {
    let promote = false;
    const result = await this.owned(identity, current, async (location: CacheAddress): Promise<Uint8Array | undefined> => {
      const hash = await resourceHash(identity), name = manifestFile(identity.mangaDecodeRevision), payload = `${location.folder}/${hash}.bin`;
      if (location.owner !== undefined) {
        // A verified older v2 ordinal resource remains readable in place.
        for (const folder of [location.folder, location.ordinal]) {
          const record = await this.manifest(`${folder}/${name}`, current, false), path = `${folder}/${hash}.bin`;
          const admitted = record?.manga === true && matches(record, identity) && record.resourceHashes.includes(hash);
          if (folder !== location.folder && !admitted) continue;
          const sidecar = admitted ? undefined : await readBounded(`${path}.sha256`, 64, current, true);
          const digest = admitted ? record?.resourceDigests?.[hash] : sidecar === undefined ? undefined :
            util.TextDecoder.create('utf-8').decodeToString(sidecar);
          const bytes = await this.verified(path, digest, current);
          if (bytes === undefined) continue;
          promote = forDownload && folder !== location.folder;
          return bytes;
        }
        if (profile(identity.mangaDecodeRevision) !== undefined) {
          const old = await resourceHash(identity, true);
          if (await fileIo.access(`${location.folder}/${old}.bin`) || await fileIo.access(`${location.ordinal}/${old}.bin`))
            throw new Error('READING_IMAGE_REPROCESS_REQUIRED');
        }
        return undefined;
      }
      const revoked = await fileIo.access(`${location.marker}.legacy-revoked`) ||
        await fileIo.access(`${location.marker}.chapter-${identity.chapterIndex}.revoked`);
      const actual = !revoked || await this.owns(location.folder, hash, identity, current) ?
        await readBounded(payload, MAX_READING_IMAGE_BYTES, current) : undefined;
      if (actual !== undefined || revoked || identity.resourceRef !== undefined || identity.imageUrl.includes('\u0000') ||
        (canonicalReadingImageBaseUrl(identity.baseUrl) ?? '').includes('\u0000')) return actual;
      const old = await resourceHash(identity, true);
      if (!await this.owns(location.legacy, old, identity, current, true)) return undefined;
      const migrated = await readBounded(`${location.legacy}/${old}.bin`, MAX_READING_IMAGE_BYTES, current);
      if (migrated !== undefined) {
        try {
          await this.store(identity, location, hash, migrated, current);
        } catch (error) {
          if ((error as Error).message === 'MANGA_RESOURCE_CANCELLED') throw error;
          // Migration write is best-effort; return the already-read legacy bytes.
        }
      }
      return migrated;
    });
    if (promote && result !== undefined) await this.publishResource(identity, result, current, true);
    return result;
  }
  private async owns(folder: string, hash: string, value: ReadingImageChapterIdentity, current: () => boolean,
    legacy: boolean = false): Promise<boolean> {
    for (const file of legacy ? ['manifest.json'] : ['text-identity.json', 'manifest.json']) {
      const row = await this.manifest(`${folder}/${file}`, current, true);
      if (row !== undefined && row.formatVersion === (legacy ? 1 : 2) && row.manga !== true &&
        matches(row, value) && row.resourceHashes.includes(hash)) return true;
    }
    return false;
  }
  private async store(value: ReadingImageCacheIdentity, location: CacheAddress, hash: string, bytes: Uint8Array, current: () => boolean): Promise<void> {
    if (location.owner === undefined && await this.freeSpace.getFreeBytes(this.volume) < bytes.length + 16 * MIB)
      throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
    const path = `${location.folder}/${hash}.bin`;
    if (location.owner !== undefined) {
      await this.writeJson(`${location.folder}/manga-identity.json`, location.owner, current, { owners: [location.owner] });
    } else {
      const metadata = `${location.folder}/text-identity.json`, known = await this.manifest(metadata, current, true);
      if (known === undefined || !matches(known, value) || !known.resourceHashes.includes(hash))
        await this.writeJson(metadata, tags(value, (known !== undefined && matches(known, value) ? known.resourceHashes : []).concat(hash)),
          current, { textOwner: value });
    }
    await this.write(path, bytes, current, location.owner !== undefined ? { owners: [location.owner] } : { textOwner: value });
    if (location.owner !== undefined)
      await this.write(`${path}.sha256`, new util.TextEncoder().encodeInto(await sha256Bytes(bytes)), current, { owners: [location.owner] });
  }
  async storeResource(identity: ReadingImageCacheIdentity, bytes: Uint8Array, current = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    await this.publishResource(identity, bytes, current);
  }
  private async publishResource(identity: ReadingImageCacheIdentity, bytes: Uint8Array, current: () => boolean,
    ifAbsent: boolean = false): Promise<void> {
    if (bytes.length < 1 || bytes.length > MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_BYTE_BUDGET');
    const owner = mangaOwner(identity), payload = bytes.slice();
    const reservation = owner === undefined ? undefined : await this.reserveExternalWrite(owner, bytes.length + 65536, identity.priority);
    try {
      await this.owned(identity, current, async address => {
        const hash = await resourceHash(identity);
        if (!ifAbsent || !(await statIfPresent(`${address.folder}/${hash}.bin`))?.isFile())
          await this.store(identity, address, hash, payload, current);
      });
    }
    finally { reservation?.release(); }
  }
  async removeResource(identity: ReadingImageCacheIdentity, current = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    await this.owned(identity, current, async address => {
      const path = `${address.folder}/${await resourceHash(identity)}.bin`;
      this.revision++;
      await unlinkIfPresent(path); await unlinkIfPresent(`${path}.sha256`);
      this.cachedInventory?.delete(path);
      this.cachedInventory?.delete(`${path}.sha256`);
      if (address.owner === undefined) {
        const legacy = await resourceHash(identity, true);
        if (await this.owns(address.legacy, legacy, identity, current, true)) {
          const legacyPath = `${address.legacy}/${legacy}.bin`;
          await unlinkIfPresent(legacyPath);
          this.cachedInventory?.delete(legacyPath);
        }
      }
    });
  }
  async markChapterComplete(identity: ReadingImageChapterIdentity, resources: ReadingImageCacheIdentity[],
    current = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    const owner = mangaOwner(identity);
    const reservation = owner === undefined ? undefined : await this.reserveExternalWrite(owner, resources.length * 220 + 65536, identity.priority);
    try {
      await this.owned(identity, current, async address => {
        const hashes = new Set<string>(), digests: Record<string, string> = {};
        for (const resource of resources) {
          if (!sameBook(resource, identity) || resource.chapterId !== identity.chapterId || resource.chapterIndex !== identity.chapterIndex ||
            resource.contentVersion !== identity.contentVersion || resource.mangaDecodeRevision !== identity.mangaDecodeRevision ||
            (owner === undefined) !== (resource.resourceRef === undefined)) throw new Error('READING_IMAGE_IDENTITY_INVALID');
          const hash = await resourceHash(resource), path = `${address.folder}/${hash}.bin`;
          if (owner !== undefined) {
            const bytes = await readBounded(path, MAX_READING_IMAGE_BYTES, current);
            if (bytes === undefined) throw new Error('READING_IMAGE_MISSING');
            digests[hash] = await sha256Bytes(bytes);
          } else if (!(await statIfPresent(path))?.isFile()) throw new Error('READING_IMAGE_MISSING');
          hashes.add(hash);
        }
        if (owner !== undefined) {
          this.cachedClasses.delete(ownerKey(owner));
          await this.writeJson(`${address.folder}/manga-identity.json`, owner, current, { owners: [owner] });
        }
        await this.writeJson(`${address.folder}/${manifestFile(identity.mangaDecodeRevision)}`,
          tags(identity, Array.from(hashes).sort(), owner, owner === undefined ? undefined : digests),
          current, owner !== undefined ? { owners: [owner] } : { textOwner: identity });
      });
    } finally { reservation?.release(); }
  }
  async isChapterComplete(identity: ReadingImageChapterIdentity): Promise<boolean> {
    const current = this.captureValidity(identity.sourceId, identity.bookId);
    return this.owned(identity, current, async address => {
      const manga = address.owner !== undefined;
      for (const folder of manga ? [address.folder, address.ordinal] : [address.folder]) {
        const manifest = await this.manifest(`${folder}/${manifestFile(identity.mangaDecodeRevision)}`, current, !manga);
        if (manifest?.formatVersion !== 2 || !matches(manifest, identity) || (manifest.manga === true) !== manga) continue;
        if (await this.completeFiles(folder, manifest, current)) return true;
      }
      return false;
    });
  }

  private async completeFiles(folder: string, manifest: Manifest, current: () => boolean): Promise<boolean> {
    try {
      for (const key of manifest.resourceHashes) {
        const path = `${folder}/${key}.bin`;
        if (manifest.manga === true ? await this.verified(path, manifest.resourceDigests?.[key], current) === undefined :
          !(await statIfPresent(path))?.isFile()) return false;
      }
      return true;
    } catch (error) {
      if ((error as Error).message !== 'MANGA_CACHE_RESOURCE_CORRUPT') throw error;
      return false;
    }
  }

  async clearBook(sourceId: string, bookId: string, manga: boolean = false): Promise<void> {
    if (!manga) await this.clearText({ sourceId, bookId });
    await this.maintainMangaStorage('clear', { sourceId, bookId });
  }
  async clearChapter(sourceId: string, bookId: string, index: number, files?: ReadingImageCleanupFile[], current?: () => boolean): Promise<void> {
    if (!Number.isSafeInteger(index) || index < 0) throw new Error('READING_IMAGE_IDENTITY_INVALID');
    await this.clearText({ sourceId, bookId }, index, files, current);
  }
  async captureClearFiles(scope: ReadingImageClearScope): Promise<string[]> {
    return (await this.scan(scope.chapterIndex === undefined, scope)).filter(file =>
      (scope.chapterIndex === undefined && file.owners.some(owner => sameBook(owner, scope))) ||
      (!scope.manga && file.textOwner !== undefined &&
        (scope.chapterIndex === undefined || file.textOwner.chapterIndex === scope.chapterIndex)))
      .map(file => this.clearFileProof(file));
  }

  async clearCapturedFiles(scope: ReadingImageClearScope, files: string[], current: () => boolean): Promise<void> {
    if (files.length === 0) return;
    const candidates = new Set(files);
    if (!scope.manga) {
      const matching = (await this.scan(false, scope)).filter(file => candidates.has(this.clearFileProof(file)));
      await this.clearText(scope, scope.chapterIndex, matching, current);
    }
    assertOperationCurrent(current);
    if (scope.chapterIndex === undefined) {
      await this.readPending();
      await this.grants.enqueue(() => this.evict('clear', scope, undefined, candidates, current));
    }
    assertOperationCurrent(current);
  }

  private clearFileProof(file: ReadingImageCleanupFile): string {
    return JSON.stringify([file.path, file.physicalKey, file.mtime, file.size]);
  }

  private async marker(scope: MangaStorageScope): Promise<string> {
    return `${this.root}/images-v2/.clear/${await sha256Text(pair(scope))}.pending`;
  }
  private async clearText(scope: MangaStorageScope, index?: number, files?: ReadingImageCleanupFile[],
    current: () => boolean = this.usable): Promise<void> {
    const key = pair(scope), restore = this.restoreEpoch, epoch = (this.epochs.get(key) ?? 0) + 1;
    this.epochs.set(key, epoch);
    const admitted = (): boolean => this.usable() && restore === this.restoreEpoch && current();
    await this.onBook(scope, async (): Promise<void> => {
      assertOperationCurrent(admitted);
      const marker = await this.marker(scope);
      if (files === undefined) {
        await this.write(index === undefined ? marker : `${marker}.chapter-${index}`, Uint8Array.of(1), admitted);
        await this.finishClears(scope, marker);
      } else {
        const matches = (await this.scan(false, scope)).filter(file => files.some(old => old.path === file.path && this.samePhysical(old.physicalKey, file.physicalKey) &&
          old.mtime === file.mtime && old.size === file.size) && file.textOwner !== undefined &&
          sameBook(file.textOwner, scope) && (index === undefined || file.textOwner.chapterIndex === index));
        if (!await this.unlink(matches, admitted)) throw new Error('DOWNLOAD_STORAGE_INVENTORY_CHANGED');
      }
    });
  }
  private async finishClears(scope: MangaStorageScope, marker: string): Promise<void> {
    const split = marker.lastIndexOf('/'), dir = marker.slice(0, split), prefix = marker.slice(split + 1);
    const names = await this.names(dir), current = (): boolean => !this.closed;
    for (const name of names) {
      const index = name === prefix ? -1 : name.startsWith(`${prefix}.chapter-`) && /^[0-9]+$/.test(name.slice(prefix.length + 9)) ?
        Number(name.slice(prefix.length + 9)) : undefined;
      if (index === undefined) continue;
      const files = (await this.scan(false, scope)).filter(file => file.textOwner !== undefined && sameBook(file.textOwner, scope) &&
        (index < 0 || file.textOwner.chapterIndex === index));
      if (!await this.unlink(files, current)) throw new Error('DOWNLOAD_STORAGE_INVENTORY_CHANGED');
      await this.write(index < 0 ? `${marker}.legacy-revoked` : `${dir}/${name}.revoked`, Uint8Array.of(1), current);
      await unlinkIfPresent(`${dir}/${name}`);
      this.cachedInventory?.delete(`${dir}/${name}`);
    }
    if (names.length > 0) this.invalidateLedger(false);
  }
  private async names(dir: string): Promise<string[]> {
    return (await statIfPresent(dir))?.isDirectory() === true ? fileIo.listFile(dir) : [];
  }
  private async unlink(files: ReadingImageCleanupFile[], current: () => boolean): Promise<boolean> {
    // Directory metadata remains available on restart until the payloads are gone.
    const ordered = files.slice().sort((a, b) => Number(a.path.endsWith('.json')) - Number(b.path.endsWith('.json')));
    this.revision++;
    for (const file of ordered) {
      const stat = await statIfPresent(file.path);
      if (stat === undefined) {
        this.cachedInventory?.delete(file.path);
        continue;
      }
      if (!current() || !this.samePhysical(file.physicalKey, this.physicalKey(stat)) || String(stat.mtimeNs) !== file.mtime || stat.size !== file.size) return false;
      await unlinkIfPresent(file.path);
      this.cachedInventory?.delete(file.path);
    }
    this.revision++;
    return true;
  }
  private async scan(includeDisplay: boolean = true, scope?: MangaStorageScope): Promise<ReadingInventoryFile[]> {
    const files: ReadingInventoryFile[] = [], directories = new Map<string, string[]>();
    const add = async (entry: MangaExternalFile, external: boolean, textOwner?: ReadingTextStorageChapter, corrupt?: boolean): Promise<void> => {
      const stat = await statIfPresent(entry.path);
      if (stat?.isFile() === true) files.push({ path: entry.path, owners: entry.owners, external, textOwner, identityCorrupt: corrupt,
        live: entry.live || (textOwner !== undefined && this.busy.has(pair(textOwner))) || entry.owners.some(owner => this.pins.has(ownerKey(owner))),
        physicalKey: this.physicalKey(stat), mtime: String(stat.mtimeNs), size: stat.size });
    };
    const roots = scope === undefined ? [`${this.root}/images-v1`, `${this.root}/images-v2`] : await this.bookRoots(scope);
    for (const root of roots) {
      if (!(await statIfPresent(root))?.isDirectory()) continue;
      for (const relative of await fileIo.listFile(root, { recursion: true })) {
        const path = root + (relative.startsWith('/') ? relative : `/${relative}`);
        const split = path.lastIndexOf('/'), dir = path.slice(0, split);
        const entries = directories.get(dir) ?? [];
        entries.push(path.slice(split + 1)); directories.set(dir, entries);
      }
    }
    const current = (): boolean => !this.closed;
    for (const [dir, entries] of directories) {
      const owners: MangaStorageChapter[] = [], text = new Map<string, ReadingTextStorageChapter>();
      const marker = `${dir}/manga-identity.json`;
      let corrupt = false;
      if (entries.includes('manga-identity.json')) {
        const owner = await this.json<MangaStorageChapter>(marker, current);
        if (owner !== undefined && typeof owner === 'object' && owner !== null && !Array.isArray(owner) &&
          typeof owner.chapterId === 'string' && typeof owner.contentVersion === 'string' &&
          dir === `${this.root}/images-v2/${await sha256Text(pair(owner))}/.manga/${await sha256Text(owner.chapterId)}/${await sha256Text(owner.contentVersion)}`)
          owners.push(owner);
        else corrupt = true;
      } else if (!dir.includes('/.manga/')) {
        for (const file of entries.filter(name => ['manifest.json', 'text-identity.json', 'manifest-script-bgra-v2.json'].includes(name))) {
          const record = await this.manifest(`${dir}/${file}`, current, file !== 'manifest-script-bgra-v2.json');
          if (record === undefined) continue;
          const address = await this.address(record);
          if (dir !== (record.formatVersion === 1 ? address.legacy : address.ordinal)) continue;
          if (record.manga === true && record.chapterId !== undefined) owners.push({ sourceId: record.sourceId, bookId: record.bookId,
            chapterId: record.chapterId, contentVersion: record.contentVersion });
          else if (record.manga !== true) for (const name of record.resourceHashes.map(hash => `${hash}.bin`).concat(file)) text.set(name, record);
        }
      }
      for (const name of entries) await add({ path: `${dir}/${name}`, owners, live: false }, false, text.get(name), corrupt);
    }
    if (includeDisplay) for (const file of await this.display?.inventory() ?? []) await add(file, true);
    return files;
  }
  private physicalKey(stat: fileIo.Stat): string { return `${this.volume}:${stat.ino}`; }
  private samePhysical(left: string, right: string): boolean {
    return left === right || `${this.volume}:${left}` === right;
  }

  private group(files: ReadingInventoryFile[]): Map<string, ReadingInventoryFile[]> {
    const physical = new Map<string, ReadingInventoryFile[]>();
    for (const file of files) {
      const aliases = physical.get(file.physicalKey) ?? [];
      aliases.push(file); physical.set(file.physicalKey, aliases);
    }
    return physical;
  }
  async captureReadingStorageInventory(): Promise<ReadingImageStorageSnapshot> {
    const writeRevision = this.revision;
    return { files: await this.scan(), writeRevision };
  }
  isReadingStorageInventoryCurrent(view: ReadingImageStorageSnapshot): boolean { return !this.closed && view.writeRevision === this.revision; }
  async readingStorageFacts(view: ReadingImageStorageSnapshot): Promise<ReadingImageStorageFacts> {
    const classes = await this.classes(view.files);
    return { physicalFiles: Array.from(this.group(view.files).values()), availableBytes: await this.freeSpace.getFreeBytes(this.volume),
      mangaClass: (owner: MangaStorageChapter): MangaStorageClass | undefined => classes.get(ownerKey(owner)) };
  }
  private withLive(file: ReadingInventoryFile): ReadingInventoryFile {
    const live = (file.external ? file.live : false) ||
      (file.textOwner !== undefined && this.busy.has(pair(file.textOwner))) ||
      file.owners.some(owner => this.pins.has(ownerKey(owner)));
    return live === file.live ? file : { ...file, live };
  }
  private async getInventory(includeDisplay: boolean = true): Promise<ReadingInventoryFile[]> {
    if (this.cachedInventory === undefined) {
      const internal = await this.scan(false);
      const next = new Map<string, ReadingInventoryFile>();
      for (const file of internal) next.set(file.path, file);
      this.cachedInventory = next;
      this.externalInventoryDirty = true;
    }
    if (includeDisplay && this.externalInventoryDirty) {
      for (const [path, file] of this.cachedInventory.entries()) {
        if (file.external) this.cachedInventory.delete(path);
      }
      for (const entry of await this.display?.inventory() ?? []) {
        const stat = await statIfPresent(entry.path);
        if (stat?.isFile() === true) {
          this.cachedInventory.set(entry.path, {
            path: entry.path,
            owners: entry.owners,
            external: true,
            identityCorrupt: false,
            live: entry.live || entry.owners.some(owner => this.pins.has(ownerKey(owner))),
            physicalKey: this.physicalKey(stat),
            mtime: String(stat.mtimeNs),
            size: stat.size,
          });
        }
      }
      this.externalInventoryDirty = false;
    }
    const result: ReadingInventoryFile[] = [];
    for (const file of this.cachedInventory.values()) {
      if (!includeDisplay && file.external) continue;
      result.push(this.withLive(file));
    }
    return result;
  }
  private async classifyOwner(owner: MangaStorageChapter): Promise<MangaStorageClass | undefined> {
    const authority = this.authority;
    if (authority === undefined) return undefined;
    const key = ownerKey(owner);
    const cached = this.cachedClasses.get(key);
    if (cached !== undefined) return cached;
    const result = await authority.classify(owner);
    this.cachedClasses.set(key, result);
    return result;
  }
  private async classes(files: ReadingInventoryFile[]): Promise<Map<string, MangaStorageClass>> {
    const owners = new Map<string, MangaStorageChapter>();
    for (const file of files) for (const item of file.owners) {
      const key = ownerKey(item);
      if (!this.cachedClasses.has(key)) owners.set(key, item);
    }
    const entries = Array.from(owners.entries()), authority = this.authority;
    if (authority !== undefined) for (let start = 0; start < entries.length; start += 128) {
      const keys = entries.slice(start, start + 128), batch = keys.map(item => item[1]);
      const results = await authority.classifyBatch?.(batch) ?? await Promise.all(batch.map(owner => authority.classify(owner)));
      if (results.length !== keys.length) throw new Error('MANGA_CACHE_CLASSIFY_BATCH_INVALID');
      for (let i = 0; i < keys.length; i++) this.cachedClasses.set(keys[i][0], results[i]);
    }
    const resolved = new Map<string, MangaStorageClass>();
    for (const file of files) for (const item of file.owners) {
      const key = ownerKey(item);
      const cls = this.cachedClasses.get(key);
      if (cls !== undefined) resolved.set(key, cls);
    }
    return resolved;
  }
  async readingStorageCleanupReceipt(before: ReadingImageCleanupInventory): Promise<MangaStorageCleanup> {
    const after = await this.scan(), retained = new Set(after.map(file => file.physicalKey));
    let deletedBytes = 0, deletedFiles = 0;
    for (const file of before.files) {
      const stat = await statIfPresent(file.path);
      if (stat?.isFile() === true && this.samePhysical(file.physicalKey, this.physicalKey(stat)) &&
        String(stat.mtimeNs) === file.mtime && stat.size === file.size) continue;
      deletedFiles++;
      const key = file.physicalKey.startsWith(`${this.volume}:`) ? file.physicalKey : `${this.volume}:${file.physicalKey}`;
      if (!retained.has(key)) { deletedBytes += file.size; retained.add(key); }
    }
    return { deletedBytes, deletedFiles };
  }

  private async readPending(): Promise<void> {
    while (true) {
      const authority = this.authority;
      const request = this.authorityReady ??= (async (): Promise<void> => {
        const grants = await authority?.pending() ?? [];
        if (authority !== this.authority) return;
        this.pending.clear();
        for (const grant of grants) this.pending.set(ownerKey(grant), grant);
        this.restoreBlocked = false;
      })();
      try {
        await request;
        if (authority !== this.authority) {
          if (this.authorityReady === request) this.authorityReady = undefined;
          continue;
        }
        return;
      } catch (error) {
        if (this.authorityReady === request) this.authorityReady = undefined;
        throw error;
      }
    }
  }
  async withMangaStorageRestore<T>(restore: () => Promise<T>): Promise<T> {
    this.restoring++; this.restoreEpoch++; this.revision++;
    this.invalidateLedger(true);
    try {
      return await this.grants.enqueue(async (): Promise<T> => {
        await Promise.all(this.lanes.map(lane => lane.enqueue(async (): Promise<void> => {})));
        try { return await restore(); }
        finally {
          this.restoreBlocked = true; this.authorityReady = undefined;
          this.invalidateLedger(true);
          await this.readPending();
        }
      });
    } finally { this.restoring--; }
  }
  private pinMangaChapter(owner: MangaStorageChapter): () => void {
    const key = ownerKey(owner);
    if (!this.mangaUsable() || this.pending.has(key)) throw new Error('MANGA_CACHE_EVICTING');
    this.pins.set(key, (this.pins.get(key) ?? 0) + 1);
    let live = true;
    return (): void => {
      if (!live) return;
      live = false;
      const remaining = (this.pins.get(key) ?? 1) - 1;
      if (remaining === 0) this.pins.delete(key); else this.pins.set(key, remaining);
    };
  }
  async reserveExternalWrite(owner: MangaStorageChapter, bytes: number, priority: ImagePriority = 'foreground',
    kind: 'original' | 'derived' = 'original'): Promise<MangaWriteReservation> {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('MANGA_CACHE_STORAGE_CAPACITY_INVALID');
    await this.readPending();
    const release = this.pinMangaChapter(owner);
    let ordinary = false;
    try {
      await this.grants.enqueue(async (): Promise<void> => {
        ordinary = kind === 'derived' || await this.classifyOwner(owner) !== 'download';
        const wanted = bytes + (priority === 'background' ? 32 * MIB : 0);
        const fits = async (): Promise<boolean> => {
          const capacity = await this.mangaStorageCapacity();
          if (capacity.freeBytes < capacity.systemReserveBytes + wanted + this.reserved) return false;
          if (!ordinary) return true;
          const files = (await this.getInventory(true)).filter(file => file.owners.length > 0), classes = await this.classes(files);
          const counted = Array.from(this.group(files).values()).filter(aliases => aliases.every(file => file.external ||
            file.owners.every(item => classes.get(ownerKey(item)) !== 'download')));
          return counted.reduce((sum, aliases) => sum + aliases[0].size, 0) + this.cachedReserved + wanted <= capacity.cacheBudgetBytes;
        };
        if (!await fits()) await this.evict('capacity', undefined, fits);
        if (!this.mangaUsable() || !await fits()) throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
        this.reserved += bytes; if (ordinary) this.cachedReserved += bytes;
      });
    } catch (error) { release(); throw error; }
    let live = true;
    return { release: (): void => {
      if (!live) return;
      live = false; this.reserved -= bytes;
      if (ordinary) this.cachedReserved -= bytes;
      release();
    } };
  }

  async mangaStorageCapacity(): Promise<MangaStorageCapacity> {
    const freeBytes = await this.freeSpace.getFreeBytes(this.volume), totalBytes = await this.freeSpace.getTotalBytes?.(this.volume);
    if (!Number.isSafeInteger(freeBytes) || freeBytes < 0 ||
      (totalBytes !== undefined && (!Number.isSafeInteger(totalBytes) || totalBytes < 0))) throw new Error('MANGA_CACHE_STORAGE_CAPACITY_INVALID');
    const systemReserveBytes = totalBytes === undefined ? 512 * MIB : Math.min(512 * MIB, Math.max(64 * MIB, Math.floor(totalBytes / 10)));
    const limits = await this.limits();
    const cacheBudgetBytes = Math.min(limits.capacityBytes ?? 10240 * MIB, totalBytes === undefined ? Number.MAX_SAFE_INTEGER : Math.max(0, totalBytes - systemReserveBytes));
    return { freeBytes, totalBytes, systemReserveBytes, cacheBudgetBytes };
  }
  async clearMangaRebuildableCache(scope?: MangaStorageScope): Promise<MangaStorageCleanup> {
    await this.readPending();
    return this.grants.enqueue(async (): Promise<MangaStorageCleanup> => {
      if (!this.mangaUsable() || this.authority === undefined) return { deletedBytes: 0, deletedFiles: 0 };
      this.invalidateLedger(true);
      const files = (await this.getInventory(true)).filter(file => scope === undefined
        ? file.external || file.owners.length > 0 || file.path.includes('/.manga/')
        : file.owners.some(owner => sameBook(owner, scope)));
      await this.evict('clear', scope);
      return this.readingStorageCleanupReceipt({ files });
    });
  }
  async maintainMangaStorage(reason: MangaStorageReason, scope?: MangaStorageScope): Promise<void> {
    await this.readPending();
    await this.grants.enqueue(() => this.evict(reason, scope));
  }
  private async evict(reason: MangaStorageReason, scope?: MangaStorageScope, enough?: () => Promise<boolean>,
    captured?: Set<string>, current: () => boolean = this.mangaUsable): Promise<void> {
    const authority = this.authority;
    if (!this.mangaUsable() || authority === undefined) return;
    const expiry: MangaExpiryGuard | undefined = reason === 'expiry' ?
      { nowSeconds: Math.floor(Date.now() / 1000), ttlSeconds: (await this.limits()).expiryDays * 86400 } : undefined;
    const candidates = new Map<string, MangaStorageChapter>();
    for (const owner of await authority.candidates(reason, scope, expiry)) candidates.set(ownerKey(owner), owner);
    for (const pending of this.pending.values()) if (pending !== null) candidates.set(ownerKey(pending), pending);
    for (const owner of candidates.values()) {
      if (!this.mangaUsable() || !current() || await enough?.() === true) return;
      if (sameBook(owner, scope)) await this.deleteOwned(owner, current, expiry, captured);
    }
    if (scope !== undefined || !this.mangaUsable()) return;
    await this.display?.clearOrphans?.(this.mangaUsable);
    this.externalInventoryDirty = true;
    if (this.busy.size > 0 || this.pins.size > 0) return;
    const files = await this.getInventory(true);
    const orphaned = Array.from(this.group(files).values()).filter(aliases => aliases.length === 1).map(aliases => aliases[0])
      .filter(file => {
        if (file.external || file.live || file.identityCorrupt || file.owners.length > 0) return false;
        if (file.path.includes('/.manga/')) return true;
        if (file.textOwner !== undefined || file.path.includes('/.clear/')) return false;
        const name = file.path.slice(file.path.lastIndexOf('/') + 1);
        return /^[0-9a-f]{64}\.bin(?:\.sha256)?$/.test(name) || /\.tmp-\d+$/.test(name);
      });
    await this.unlink(orphaned, (): boolean => this.mangaUsable() && this.busy.size === 0 && this.pins.size === 0);
  }
  async deleteMangaVersion(owner: MangaStorageChapter, current: () => boolean = this.mangaUsable): Promise<boolean> {
    await this.readPending();
    return this.grants.enqueue(() => this.deleteOwned(owner, current));
  }
  private async deleteOwned(owner: MangaStorageChapter, current: () => boolean, expiry?: MangaExpiryGuard,
    captured?: Set<string>): Promise<boolean> {
    const key = ownerKey(owner), authority = this.authority;
    const deferred = (): boolean => {
      if (captured !== undefined) throw new Error('READING_IMAGE_CLEAR_ASSETS_DEFERRED');
      return false;
    };
    if (authority === undefined) return deferred();
    return this.onBook(owner, async (): Promise<boolean> => {
      if (!this.mangaUsable() || !current()) return deferred();
      const files = await this.getInventory(true), owned = files.filter(row => row.owners.some(item => ownerKey(item) === key));
      if (captured !== undefined && (owned.length === 0 || owned.some(file => !captured.has(this.clearFileProof(file))))) return false;
      if (this.pins.has(key)) return deferred();
      const physical = new Set(owned.map(file => file.physicalKey));
      if (files.some(file => physical.has(file.physicalKey) && (file.live || file.owners.length !== 1 || ownerKey(file.owners[0]) !== key)))
        return deferred();
      let grant = this.pending.get(key);
      if (grant === undefined) {
        this.pending.set(key, null);
        try {
          grant = await authority.claim(owner, expiry);
          if (grant === undefined) return deferred();
          if (ownerKey(grant) !== key || !grant.grantToken) throw new Error('MANGA_EVICTION_GRANT_INVALID');
          this.pending.set(key, grant);
        } finally { if (this.pending.get(key) === null) this.pending.delete(key); }
      }
      if (grant === null) return deferred();
      let removed = false;
      try {
        if (!this.mangaUsable() || !current() || this.pins.has(key)) return deferred();
        const external = owned.filter(file => file.external);
        if (external.length > 0) {
          if (await this.display?.remove(grant, external) !== true) return deferred();
          for (const file of external) this.cachedInventory?.delete(file.path);
          this.externalInventoryDirty = true;
        }
        removed = await this.unlink(owned.filter(file => !file.external), (): boolean => this.mangaUsable() && current());
        if (removed) this.cachedClasses.delete(key);
        return removed || deferred();
      } finally {
        await authority.complete(grant, removed);
        this.pending.delete(key);
      }
    });
  }
  private async downloads(scope: MangaStorageScope, current?: () => boolean): Promise<MangaStorageChapter[]> {
    const files = await this.scan(false, scope);
    const classes = await this.classes(files), found = new Map<string, MangaStorageChapter>();
    for (const file of files) for (const item of file.owners) {
      const key = ownerKey(item);
      if (sameBook(item, scope) && classes.get(key) === 'download') found.set(key, item);
    }
    assertOperationCurrent(current);
    return Array.from(found.values());
  }
  async listMangaDownloadChapters(sourceId: string, bookId: string, current?: () => boolean): Promise<Array<{ sourceId: string; bookId: string; chapterId: string }>> {
    const chapters = new Set((await this.downloads({ sourceId, bookId }, current)).map(item => item.chapterId));
    return Array.from(chapters).map(chapterId => ({ sourceId, bookId, chapterId }));
  }
  async listMangaDownloadVersions(scope: { sourceId: string; bookId: string; chapterId: string }, current?: () => boolean): Promise<string[]> {
    return (await this.downloads(scope, current)).filter(item => item.chapterId === scope.chapterId).map(item => item.contentVersion);
  }
}
