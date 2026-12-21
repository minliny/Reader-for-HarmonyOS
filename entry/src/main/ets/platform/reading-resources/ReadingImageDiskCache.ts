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
const DEFAULT_MANGA_CACHE_LIMIT_MB = 2048;
const SYSTEM_RESERVE_BYTES = 512 * MIB;
const WRITE_CHUNK_BYTES = MIB;
export const MAX_READING_IMAGE_BYTES = 16 * MIB;
const MAX_DEFERRED_WRITE_BYTES = 32 * MIB;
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
  complete(grant: MangaStorageGrant, removed: boolean): Promise<boolean>;
  pending(): Promise<MangaStorageGrant[]>;
}
export type MangaExternalFile = { path: string; owners: MangaStorageChapter[]; live: boolean; };
export interface MangaExternalStorage {
  inventory(background?: boolean): Promise<MangaExternalFile[]>;
  isLive(path: string): boolean;
  remove(owner: MangaStorageChapter, files: MangaExternalFile[], guard: MangaDisplayRemoval): Promise<boolean>;
  clearOrphans?(guard: MangaDisplayRemoval): Promise<number>;
}
/** A live permit is available only while the sampled capacity remains insufficient. */
export type MangaEvictionCheck = () => Promise<(() => boolean) | undefined>;
export interface MangaDisplayRemoval {
  current: () => boolean;
  capacity?: MangaEvictionCheck;
  onUnlinked?: (path: string) => void;
  background?: boolean;
}
export interface MangaWriteReservation { release(): void; }
export type SharedDownloadStoragePolicy = { capacityBytes: number; expiryDays: number; };
export type ReadingTextStorageChapter = MangaStorageScope & { chapterIndex: number; };
export function projectTextOwner(owner: ReadingTextStorageChapter): ReadingTextStorageChapter {
  return { sourceId: owner.sourceId, bookId: owner.bookId, chapterIndex: owner.chapterIndex };
}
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
  current: () => boolean, metadata?: AtomicPayloadMetadata, background?: boolean) => Promise<Uint8Array>;

export type AtomicPayloadLane = 'pixels' | 'metadata' | 'maintenance';
export type AtomicPayloadDispatch = (lane: AtomicPayloadLane, path: string, expected: number,
  maximum: number, textManifest: boolean) => Promise<ArrayBuffer>;

export function selectAtomicPayloadLane(mode: AtomicPayloadMetadata, background: boolean): AtomicPayloadLane {
  return background ? 'maintenance' : mode === false ? 'pixels' : 'metadata';
}

export function createAtomicPayloadReaderAdapter(dispatch: AtomicPayloadDispatch): MangaAtomicPayloadReader {
  const pixels = new AsyncSerialLane(), metadata = new AsyncSerialLane(), maintenance = new AsyncSerialLane();
  return async (path, expected, maximum, current, mode = false, background = false): Promise<Uint8Array> => {
    if (mode === true && maximum > 2 * MIB) throw new Error('MANGA_ATOMIC_PAYLOAD_BUDGET');
    assertOperationCurrent(current);
    const lane = selectAtomicPayloadLane(mode, background);
    const queue = lane === 'pixels' ? pixels : lane === 'metadata' ? metadata : maintenance;
    return queue.enqueue(async (): Promise<Uint8Array> => {
      assertOperationCurrent(current);
      const bytes = await dispatch(lane, path, expected, maximum, mode === 'text-manifest');
      assertOperationCurrent(current);
      if (bytes === undefined || bytes === null || bytes.byteLength !== expected || expected > maximum)
        throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
      return new Uint8Array(bytes);
    });
  };
}

export class MangaCacheCorruptResource extends Error {
  readonly folder: string;

  constructor(folder: string) {
    super('MANGA_CACHE_RESOURCE_CORRUPT');
    this.folder = folder;
  }
}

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
function isMissingFile(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const failure = error as Error & { code?: number | string };
  return failure.code === NO_ENTRY || failure.code === 'ENOENT' || failure.message === 'ENOENT';
}
export async function statIfPresent(path: string): Promise<fileIo.Stat | undefined> {
  try { return await fileIo.stat(path); }
  catch (error) {
    if (isMissingFile(error)) return undefined;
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
  metadata: AtomicPayloadMetadata = false, background: boolean = false): Promise<Uint8Array | undefined> {
  assertOperationCurrent(current);
  const stat = await statIfPresent(path);
  if (stat === undefined || !usablePayload(stat, maximum)) return undefined;
  if (mangaAtomicPayloadReader === undefined) throw new Error('MANGA_ATOMIC_READER_UNAVAILABLE');
  try {
    return await mangaAtomicPayloadReader(path, stat.size, metadata === 'text-manifest' ? stat.size : maximum, current, metadata, background);
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}
function usablePayload(stat?: fileIo.Stat, maximum: number = MAX_READING_IMAGE_BYTES): boolean {
  return stat !== undefined && stat.isFile() && stat.size >= 1 && stat.size <= maximum;
}
function readingImageWriteScratchBytes(byteLength: number): number {
  return Math.min(byteLength, WRITE_CHUNK_BYTES);
}

// Detached writes can outlive their Runtime while the platform finishes I/O.
const deferredImageWrites = { pendingBytes: 0 };

export function tryReserveDeferredImageWrite(byteLength: number): (() => void) | undefined {
  // Identity JSON can need a full chunk of its own.
  const cost = byteLength + readingImageWriteScratchBytes(byteLength) + WRITE_CHUNK_BYTES;
  if (cost > MAX_DEFERRED_WRITE_BYTES - deferredImageWrites.pendingBytes) return undefined;
  deferredImageWrites.pendingBytes += cost;
  let reserved = true;
  return (): void => {
    if (!reserved) return;
    reserved = false;
    deferredImageWrites.pendingBytes -= cost;
  };
}

export async function publishBytes(path: string, temporary: string, bytes: Uint8Array, current: () => boolean): Promise<void> {
  assertOperationCurrent(current);
  try {
    const file = await fileIo.open(temporary, fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
    try {
      const scratch = new Uint8Array(readingImageWriteScratchBytes(bytes.byteLength));
      for (let offset = 0; offset < bytes.length;) {
        assertOperationCurrent(current);
        const length = Math.min(scratch.byteLength, bytes.length - offset);
        scratch.set(bytes.subarray(offset, offset + length));
        const wrote = await fileIo.write(file.fd, scratch.buffer, { length });
        if (!Number.isSafeInteger(wrote) || wrote < 1 || wrote > length) throw new Error('READING_IMAGE_SHORT_WRITE');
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

interface MangaCapacitySnapshot {
  revision: number;
  reservations: number;
  free: number;
  budget: number;
  forCache: boolean;
}

interface CachedMangaManifest {
  physicalKey: string;
  size: number;
  mtime: string;
  record: Manifest;
  hashes: Set<string>;
}

/** Book mutations serialize. Readers verify atomically published paths and pin manga editions against eviction. */
export class ReadingImageDiskCache {
  private readonly root: string;
  private readonly volume: string;
  private readonly freeSpace: ReadingImageFreeSpaceProbe;
  private readonly lanes: AsyncSerialLane[] = [new AsyncSerialLane(), new AsyncSerialLane()];
  private readonly textClears = new Map<string, number>();
  private readonly recoveringTextClears = new Set<string>();
  private readonly grants: AsyncSerialLane = new AsyncSerialLane();
  private readonly epochs: Map<string, number> = new Map<string, number>();
  private globalCacheEpoch: number = 0;
  private readonly pins: Map<string, number> = new Map<string, number>();
  private readonly publishingManga = new Set<string>();
  private readonly migratingText = new Set<string>();
  private readonly pending: Map<string, MangaStorageGrant | null> = new Map<string, MangaStorageGrant | null>();
  private readonly busy: Map<string, number> = new Map<string, number>();
  private authority: MangaStorageAuthority | undefined;
  private display: MangaExternalStorage | undefined;
  private authorityReady: Promise<void> | undefined;
  private authorityReadyEpoch: number = -1;
  private authorityReadySeq: number = -1;
  private authorityReadyAuthority: MangaStorageAuthority | undefined;
  private activeAuthorityReadSeq: number = 0;
  private limits: () => Promise<ReadingStorageLimits> = async (): Promise<ReadingStorageLimits> => ({ expiryDays: 7 });
  private serial: number = 0;
  private revision: number = 0;
  private reservationRevision: number = 0;
  private restoreEpoch: number = 0;
  private restoring: number = 0;
  private restoreBlocked: boolean = false;
  private reserved: number = 0;
  private cachedReserved: number = 0;
  private closed: boolean = false;
  private cachedInventory: Map<string, ReadingInventoryFile> | undefined;
  private externalInventoryDirty: boolean = true;
  private readonly cachedClasses: Map<string, MangaStorageClass> = new Map<string, MangaStorageClass>();
  private readonly mangaManifestCache: Map<string, CachedMangaManifest> = new Map<string, CachedMangaManifest>();
  private readonly usable = (): boolean => !this.closed && this.restoring === 0;
  private readonly mangaUsable = (): boolean => this.usable() && !this.restoreBlocked;

  constructor(context: common.UIAbilityContext, probe: ReadingImageFreeSpaceProbe = new HarmonyReadingImageFreeSpaceProbe()) {
    this.volume = readerHostFilesDirectory(context.filesDir);
    this.root = `${this.volume}/reader-offline`;
    this.freeSpace = probe;
  }
  private invalidateLedger(clearClasses: boolean = false): void {
    this.revision++;
    this.cachedInventory = undefined;
    this.externalInventoryDirty = true;
    this.mangaManifestCache.clear();
    if (clearClasses) this.cachedClasses.clear();
  }
  invalidateMangaClassifications(scope?: MangaStorageScope & { chapterId?: string }): void {
    this.revision++;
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
  close(): void {
    this.closed = true;
    this.activeAuthorityReadSeq++;
    this.authorityReady = undefined;
    this.revision++;
    this.invalidateLedger(true);
  }
  setMangaStorageAuthority(authority: MangaStorageAuthority): void {
    this.authority = authority;
    this.activeAuthorityReadSeq++;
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
  setStorageLimits(read: () => Promise<ReadingStorageLimits>): void { this.limits = read; this.revision++; }

  captureValidity(sourceId: string, bookId: string, current?: () => boolean): () => boolean {
    const key = pair({ sourceId, bookId }), epoch = this.epochs.get(key), globalEpoch = this.globalCacheEpoch, restore = this.restoreEpoch;
    return (): boolean => this.usable() && this.epochs.get(key) === epoch && this.globalCacheEpoch === globalEpoch &&
      this.restoreEpoch === restore && current?.() !== false;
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
        if (address.owner === undefined) await this.finishClears(identity, address.marker);
        assertOperationCurrent(current);
        return work(address);
      });
    } finally { release?.(); }
  }
  private async readOwned<T>(identity: ReadingImageChapterIdentity, current: () => boolean, absent: T,
    read: (location: CacheAddress) => Promise<T>): Promise<T> {
    const location = await this.address(identity);
    assertOperationCurrent(current);
    if (location.owner !== undefined) {
      await this.readPending();
      assertOperationCurrent(current);
      if (this.pending.has(ownerKey(location.owner))) return absent;
      const release = this.pinMangaChapter(location.owner);
      try {
        const result = await read(location);
        assertOperationCurrent(current);
        return result;
      } finally { release(); }
    }
    const key = pair(identity);
    const clearPending = (): Promise<boolean[]> => Promise.all([fileIo.access(location.marker),
      fileIo.access(`${location.marker}.chapter-${identity.chapterIndex}`)]);
    const admitted = (): boolean => this.usable() && current() && !this.textClears.has(key);
    if (!admitted()) return absent;
    if ((await clearPending()).some(Boolean)) {
      this.scheduleClearRecovery(identity, location.marker);
      return absent;
    }
    if (!admitted()) return absent;
    try {
      const result = await read(location);
      assertOperationCurrent(current);
      return admitted() ? result : absent;
    } catch (error) {
      assertOperationCurrent(current);
      if (admitted()) throw error;
      return absent;
    }
  }
  private async write(path: string, data: Uint8Array, current: () => boolean,
    meta?: { owners?: MangaStorageChapter[]; textOwner?: ReadingTextStorageChapter }): Promise<void> {
    this.revision++;
    try {
      await ensureDirectory(path.slice(0, path.lastIndexOf('/')));
      await publishBytes(path, `${path}.tmp-${++this.serial}`, data, current);
      this.mangaManifestCache.delete(path);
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
  private async json<T>(path: string, current: () => boolean, text: boolean = false,
    background: boolean = false): Promise<T | undefined> {
    const bytes = await readBounded(path, text ? 64 * MIB : 2 * MIB, current, text ? 'text-manifest' : true, background);
    if (bytes === undefined) return undefined;
    try {
      const parsed = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes)) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
      return parsed as T;
    } catch (_) {
      return undefined;
    }
  }
  private async manifest(path: string, current: () => boolean, text: boolean, background: boolean = false): Promise<Manifest | undefined> {
    const row = await this.json<Manifest>(path, current, text, background);
    return row !== undefined && typeof row === 'object' && row !== null && !Array.isArray(row) &&
      (row.formatVersion === 1 || row.formatVersion === 2) && typeof row.sourceId === 'string' &&
      typeof row.bookId === 'string' && typeof row.contentVersion === 'string' && Number.isSafeInteger(row.chapterIndex) &&
      row.chapterIndex >= 0 && Array.isArray(row.resourceHashes) && row.resourceHashes.every(hash => SHA.test(hash)) ? row : undefined;
  }
  private async verified(path: string, digest: string | undefined, current: () => boolean,
    background: boolean = false): Promise<Uint8Array | undefined> {
    const bytes = await readBounded(path, MAX_READING_IMAGE_BYTES, current, false, background);
    if (bytes !== undefined && (digest === undefined || !SHA.test(digest) || await sha256Bytes(bytes) !== digest))
      throw new Error('MANGA_CACHE_RESOURCE_CORRUPT');
    assertOperationCurrent(current);
    return bytes;
  }

  private async mangaManifest(path: string, current: () => boolean, background: boolean): Promise<{ record: Manifest; hashes: Set<string> } | undefined> {
    const stat = await statIfPresent(path);
    if (stat?.isFile() !== true) {
      this.mangaManifestCache.delete(path);
      return undefined;
    }
    const physicalKey = this.physicalKey(stat);
    const mtime = String(stat.mtimeNs);
    const cached = this.mangaManifestCache.get(path);
    if (cached !== undefined && cached.physicalKey === physicalKey && cached.size === stat.size && cached.mtime === mtime) {
      return { record: cached.record, hashes: cached.hashes };
    }
    const record = await this.manifest(path, current, false, background);
    if (record === undefined) {
      this.mangaManifestCache.delete(path);
      return undefined;
    }
    const hashes = new Set<string>(record.resourceHashes);
    if (this.mangaManifestCache.size >= 16) {
      const oldest = this.mangaManifestCache.keys().next().value;
      if (oldest !== undefined) this.mangaManifestCache.delete(oldest);
    }
    this.mangaManifestCache.set(path, { physicalKey, size: stat.size, mtime, record, hashes });
    return { record, hashes };
  }

  private async readMangaResource(identity: ReadingImageCacheIdentity, folder: string, canonical: boolean,
    hash: string, current: () => boolean, background: boolean): Promise<Uint8Array | undefined> {
    const entry = await this.mangaManifest(`${folder}/${manifestFile(identity.mangaDecodeRevision)}`, current, background);
    const record = entry?.record;
    const admitted = record?.manga === true && matches(record, identity) && entry?.hashes.has(hash) === true;
    if (!canonical && !admitted) return undefined;
    const path = `${folder}/${hash}.bin`;
    const sidecar = admitted ? undefined : await readBounded(`${path}.sha256`, 64, current, true, background);
    const digest = admitted ? record?.resourceDigests?.[hash] : sidecar === undefined ? undefined :
      util.TextDecoder.create('utf-8').decodeToString(sidecar);
    try {
      return await this.verified(path, digest, current, background);
    } catch (error) {
      if ((error as Error).message === 'MANGA_CACHE_RESOURCE_CORRUPT') throw new MangaCacheCorruptResource(folder);
      throw error;
    }
  }

  async loadResource(identity: ReadingImageCacheIdentity, current: () => boolean = this.captureValidity(identity.sourceId, identity.bookId),
    forDownload: boolean = false): Promise<Uint8Array | undefined> {
    const background = forDownload || identity.priority === 'background';
    let promote = false;
    let corruptCanonical: MangaCacheCorruptResource | undefined;
    let migrationPath: string | undefined;
    const result = await this.readOwned<Uint8Array | undefined>(identity, current, undefined, async (location: CacheAddress): Promise<Uint8Array | undefined> => {
      const hash = await resourceHash(identity), payload = `${location.folder}/${hash}.bin`;
      if (location.owner !== undefined) {
        let canonicalFailure: Error | undefined;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const bytes = await this.readMangaResource(identity, location.folder, true, hash, current, background);
            if (bytes !== undefined) return bytes;
            canonicalFailure = undefined;
            break;
          } catch (error) {
            if (!(error instanceof MangaCacheCorruptResource) && (error as Error).message !== 'MANGA_ATOMIC_PAYLOAD_CHANGED')
              throw error;
            assertOperationCurrent(current);
            canonicalFailure = error as Error;
          }
        }
        // A verified older v2 ordinal resource remains readable in place.
        const ordinal = await this.readMangaResource(identity, location.ordinal, false, hash, current, background);
        if (ordinal !== undefined) {
          promote = forDownload;
          if (canonicalFailure instanceof MangaCacheCorruptResource) corruptCanonical = canonicalFailure;
          return ordinal;
        }
        if (canonicalFailure !== undefined && !this.publishingManga.has(payload)) throw canonicalFailure;
        if (profile(identity.mangaDecodeRevision) !== undefined) {
          const old = await resourceHash(identity, true);
          if (await fileIo.access(`${location.folder}/${old}.bin`) || await fileIo.access(`${location.ordinal}/${old}.bin`))
            throw new Error('READING_IMAGE_REPROCESS_REQUIRED');
        }
        return undefined;
      }
      const revoked = await fileIo.access(`${location.marker}.legacy-revoked`) ||
        await fileIo.access(`${location.marker}.chapter-${identity.chapterIndex}.revoked`);
      const actual = !revoked || await this.owns(location.folder, hash, identity, current, false, background) ?
        await readBounded(payload, MAX_READING_IMAGE_BYTES, current, false, background) : undefined;
      if (actual !== undefined || revoked || identity.resourceRef !== undefined || identity.imageUrl.includes('\u0000') ||
        (canonicalReadingImageBaseUrl(identity.baseUrl) ?? '').includes('\u0000')) return actual;
      const old = await resourceHash(identity, true);
      if (!await this.owns(location.legacy, old, identity, current, true, background)) return undefined;
      const migrated = await readBounded(`${location.legacy}/${old}.bin`, MAX_READING_IMAGE_BYTES, current, false, background);
      if (migrated !== undefined) migrationPath = payload;
      return migrated;
    });
    if (promote && result !== undefined) {
      if (corruptCanonical !== undefined) await this.removeCorruptResource(identity, corruptCanonical, current, background);
      await this.publishResource(identity, result, current, true);
    }
    if (migrationPath !== undefined && result !== undefined) {
      if (forDownload) await this.publishResource({ ...identity, priority: 'background' }, result, current, true);
      else this.migrateLegacyText(identity, migrationPath, result, current);
    }
    return result;
  }

  private migrateLegacyText(identity: ReadingImageCacheIdentity, path: string, bytes: Uint8Array, current: () => boolean): void {
    if (this.migratingText.has(path)) return;
    const release = tryReserveDeferredImageWrite(bytes.byteLength);
    if (release === undefined) return;
    let snapshot: Uint8Array;
    try {
      // The caller owns the returned bytes. The detached write gets one private snapshot.
      snapshot = bytes.slice();
    } catch (_) {
      release();
      return;
    }
    this.migratingText.add(path);
    const background: ReadingImageCacheIdentity = { ...identity, priority: 'background' };
    void this.publishResource(background, snapshot, current, true).catch((): void => {
      // The legacy bytes remain readable.
    }).finally((): void => {
      this.migratingText.delete(path);
      release();
    });
  }
  private async owns(folder: string, hash: string, value: ReadingImageChapterIdentity, current: () => boolean,
    legacy: boolean = false, background: boolean = false): Promise<boolean> {
    for (const file of legacy ? ['manifest.json'] : ['text-identity.json', 'manifest.json']) {
      const row = await this.manifest(`${folder}/${file}`, current, true, background);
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
      const metadata = `${location.folder}/text-identity.json`, known = await this.manifest(metadata, current, true, value.priority === 'background');
      if (known === undefined || !matches(known, value) || !known.resourceHashes.includes(hash))
        await this.writeJson(metadata, tags(value, (known !== undefined && matches(known, value) ? known.resourceHashes : []).concat(hash)),
          current, { textOwner: projectTextOwner(value) });
    }
    if (location.owner === undefined) {
      await this.write(path, bytes, current, { textOwner: projectTextOwner(value) });
      return;
    }
    this.publishingManga.add(path);
    try {
      const meta = { owners: [location.owner] };
      const digest = await sha256Bytes(bytes);
      await this.write(path, bytes, current, meta);
      try {
        await this.write(`${path}.sha256`, new util.TextEncoder().encodeInto(digest), current, meta);
      } catch (error) {
        await this.unlinkResourceAt(path).catch((cleanupError: unknown): void => {
          console.warn('ReadingImageDiskCache sidecar rollback unlink failed', cleanupError);
        });
        throw error;
      }
    } finally {
      this.publishingManga.delete(path);
    }
  }
  async storeResource(identity: ReadingImageCacheIdentity, bytes: Uint8Array, current = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    await this.publishResource(identity, bytes.slice(), current);
  }
  /** Transfers an exclusively owned buffer to the cache writer. */
  async storeOwnedResource(identity: ReadingImageCacheIdentity, bytes: Uint8Array, current: () => boolean,
    ifAbsent: boolean = false): Promise<void> {
    await this.publishResource(identity, bytes, current, ifAbsent);
  }
  private async hasCommittedResource(identity: ReadingImageCacheIdentity, address: CacheAddress, hash: string,
    current: () => boolean): Promise<boolean> {
    if (!usablePayload(await statIfPresent(`${address.folder}/${hash}.bin`))) return false;
    if (address.owner === undefined) return true;
    try {
      return await this.readMangaResource(identity, address.folder, true, hash, current, true) !== undefined;
    } catch (error) {
      if (error instanceof MangaCacheCorruptResource) return false;
      throw error;
    }
  }
  private async publishResource(identity: ReadingImageCacheIdentity, bytes: Uint8Array, current: () => boolean,
    ifAbsent: boolean = false): Promise<void> {
    if (bytes.length < 1 || bytes.length > MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_BYTE_BUDGET');
    const owner = mangaOwner(identity);
    const hash = await resourceHash(identity);
    // Skip the capacity reservation when a competing write already committed
    // the page, then check again after admission before publishing.
    if (ifAbsent && owner !== undefined && await this.owned(identity, current,
      address => this.hasCommittedResource(identity, address, hash, current))) return;
    const reservation = owner === undefined ? undefined : await this.reserveExternalWrite(owner, bytes.length + 65536, identity.priority);
    try {
      await this.owned(identity, current, async address => {
        if (!ifAbsent || !await this.hasCommittedResource(identity, address, hash, current))
          await this.store(identity, address, hash, bytes, current);
      });
    }
    finally { reservation?.release(); }
  }
  async removeCorruptResource(identity: ReadingImageCacheIdentity, corruption: MangaCacheCorruptResource,
    current: () => boolean, background: boolean): Promise<void> {
    await this.owned(identity, current, async address => {
      const folder = corruption.folder;
      if (address.owner === undefined || (folder !== address.folder && folder !== address.ordinal)) return;
      const hash = await resourceHash(identity);
      try {
        await this.readMangaResource(identity, folder, folder === address.folder, hash, current, background);
      } catch (error) {
        if (!(error instanceof MangaCacheCorruptResource)) throw error;
        assertOperationCurrent(current);
        await this.unlinkResourceAt(`${folder}/${hash}.bin`);
      }
    });
  }
  async removeResource(identity: ReadingImageCacheIdentity, current = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    await this.owned(identity, current, async address => {
      await this.unlinkResourceAt(`${address.folder}/${await resourceHash(identity)}.bin`);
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
  private async unlinkResourceAt(path: string): Promise<void> {
    this.revision++;
    await unlinkIfPresent(path);
    await unlinkIfPresent(`${path}.sha256`);
    this.cachedInventory?.delete(path);
    this.cachedInventory?.delete(`${path}.sha256`);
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
            if (!usablePayload(await statIfPresent(path))) throw new Error('READING_IMAGE_MISSING');
            // Reuse the write-time .sha256 sidecar instead of re-reading and hashing .bin:
            // this preserves the original good digest so pre-seal .bin bit-flips fail closed
            // in loadResource() (MANGA_CACHE_RESOURCE_CORRUPT) rather than blessing corrupt bytes.
            const sidecar = await readBounded(`${path}.sha256`, 64, current, true, identity.priority === 'background');
            const sidecarDigest = sidecar === undefined ? undefined : util.TextDecoder.create('utf-8').decodeToString(sidecar);
            if (sidecarDigest !== undefined && SHA.test(sidecarDigest)) {
              digests[hash] = sidecarDigest;
            } else {
              const bytes = await readBounded(path, MAX_READING_IMAGE_BYTES, current, false, identity.priority === 'background');
              if (bytes === undefined) throw new Error('READING_IMAGE_MISSING');
              digests[hash] = await sha256Bytes(bytes);
            }
          } else if (!usablePayload(await statIfPresent(path))) throw new Error('READING_IMAGE_MISSING');
          hashes.add(hash);
        }
        if (owner !== undefined) {
          this.cachedClasses.delete(ownerKey(owner));
          await this.writeJson(`${address.folder}/manga-identity.json`, owner, current, { owners: [owner] });
        }
        await this.writeJson(`${address.folder}/${manifestFile(identity.mangaDecodeRevision)}`,
          tags(identity, Array.from(hashes).sort(), owner, owner === undefined ? undefined : digests),
          current, owner !== undefined ? { owners: [owner] } : { textOwner: projectTextOwner(identity) });
      });
    } finally { reservation?.release(); }
  }
  async isChapterComplete(identity: ReadingImageChapterIdentity): Promise<boolean> {
    const current = this.captureValidity(identity.sourceId, identity.bookId);
    return this.readOwned(identity, current, false, async address => {
      const manga = address.owner !== undefined, background = identity.priority === 'background';
      for (const folder of manga ? [address.folder, address.ordinal] : [address.folder]) {
        const manifest = await this.manifest(`${folder}/${manifestFile(identity.mangaDecodeRevision)}`, current, !manga, background);
        if (manifest?.formatVersion !== 2 || !matches(manifest, identity) || (manifest.manga === true) !== manga) continue;
        if (await this.completeFiles(folder, manifest)) return true;
      }
      return false;
    });
  }

  private async completeFiles(folder: string, manifest: Manifest): Promise<boolean> {
    for (const key of manifest.resourceHashes) {
      const path = `${folder}/${key}.bin`;
      if (manifest.manga === true) {
        const digest = manifest.resourceDigests?.[key];
        if (digest === undefined || !SHA.test(digest) || !usablePayload(await statIfPresent(path))) return false;
      } else if (!usablePayload(await statIfPresent(path))) {
        return false;
      }
    }
    return true;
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
    this.textClears.set(key, epoch);
    try {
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
    } finally {
      if (this.textClears.get(key) === epoch) this.textClears.delete(key);
    }
  }
  private scheduleClearRecovery(scope: MangaStorageScope, marker: string): void {
    const key = pair(scope);
    if (!this.usable() || this.recoveringTextClears.has(key)) return;
    const restore = this.restoreEpoch;
    this.recoveringTextClears.add(key);
    const current = (): boolean => this.usable() && this.restoreEpoch === restore;
    void this.onBook(scope, async (): Promise<void> => {
      if (current()) await this.finishClears(scope, marker, current);
    }).catch((): void => {
      // The durable marker fences the next read until recovery succeeds.
    }).finally((): void => { this.recoveringTextClears.delete(key); });
  }

  private async finishClears(scope: MangaStorageScope, marker: string, current: () => boolean = this.usable): Promise<void> {
    const split = marker.lastIndexOf('/'), dir = marker.slice(0, split), prefix = marker.slice(split + 1);
    const names = await this.names(dir);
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
  private sortJsonLast<T extends { path: string }>(files: T[]): T[] {
    const rank = (path: string): number => path.endsWith('/manga-identity.json') ? 2 : path.endsWith('.json') ? 1 : 0;
    return files.slice().sort((a, b) => rank(a.path) - rank(b.path));
  }
  private async unlink(files: ReadingImageCleanupFile[], current: () => boolean, capacity?: MangaEvictionCheck): Promise<boolean> {
    // Directory metadata remains available on restart until the payloads are gone,
    // and manga-identity.json stays last so interrupted corrupt-dir cleanup remains identifiable.
    const ordered = this.sortJsonLast(files);
    for (const file of ordered) {
      let permit = await capacity?.();
      if (capacity !== undefined && permit === undefined) return false;
      let stat = await statIfPresent(file.path);
      for (let sample = 0; sample < 8 && stat !== undefined && permit?.() === false && current(); sample++) {
        permit = await capacity?.();
        if (permit === undefined) return false;
        stat = await statIfPresent(file.path);
      }
      if (stat === undefined) {
        if (this.cachedInventory?.delete(file.path)) this.revision++;
        continue;
      }
      if (!current() || !this.samePhysical(file.physicalKey, this.physicalKey(stat)) ||
        String(stat.mtimeNs) !== file.mtime || stat.size !== file.size ||
        (capacity !== undefined && permit?.() !== true)) return false;
      this.revision++;
      try {
        await unlinkIfPresent(file.path);
        this.cachedInventory?.delete(file.path);
      } finally { this.revision++; }
    }
    return true;
  }
  private async scan(includeDisplay: boolean = true, scope?: MangaStorageScope, background: boolean = true): Promise<ReadingInventoryFile[]> {
    const files: ReadingInventoryFile[] = [], directories = new Map<string, string[]>();
    const add = async (entry: MangaExternalFile, external: boolean, textOwner?: ReadingTextStorageChapter, corrupt?: boolean): Promise<void> => {
      const stat = await statIfPresent(entry.path);
      if (stat?.isFile() === true) files.push({ path: entry.path, owners: entry.owners, external, textOwner, identityCorrupt: corrupt,
        live: entry.live || (!external && ((textOwner !== undefined && this.busy.has(pair(textOwner))) ||
        entry.owners.some(owner => this.pins.has(ownerKey(owner))))),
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
        const verified = await this.verifyMangaIdentity(dir, await this.json<MangaStorageChapter>(marker, current, false, background));
        if (verified !== undefined) {
          owners.push(verified);
        } else {
          const recovered = await this.recoverMangaOwnerFromManifest(dir, entries, current, background);
          if (recovered !== undefined) owners.push(recovered);
          else corrupt = true;
        }
      } else if (!dir.includes('/.manga/')) {
        for (const file of entries.filter(name => ['manifest.json', 'text-identity.json', 'manifest-script-bgra-v2.json'].includes(name))) {
          const record = await this.manifest(`${dir}/${file}`, current, file !== 'manifest-script-bgra-v2.json', background);
          if (record === undefined) continue;
          const address = await this.address(record);
          if (dir !== (record.formatVersion === 1 ? address.legacy : address.ordinal)) continue;
          if (record.manga === true && record.chapterId !== undefined) owners.push({ sourceId: record.sourceId, bookId: record.bookId,
            chapterId: record.chapterId, contentVersion: record.contentVersion });
          else if (record.manga !== true) {
            const textOwner = projectTextOwner(record);
            for (const name of record.resourceHashes.map(hash => `${hash}.bin`).concat(file)) text.set(name, textOwner);
          }
        }
      }
      for (const name of entries) await add({ path: `${dir}/${name}`, owners, live: false }, false, text.get(name), corrupt);
    }
    if (includeDisplay) for (const file of await this.display?.inventory(background) ?? []) await add(file, true);
    return files;
  }
  private isCanonicalMangaVersionDir(dir: string): boolean {
    const prefix = `${this.root}/images-v2/`;
    if (!dir.startsWith(prefix)) return false;
    const parts = dir.slice(prefix.length).split('/');
    return parts.length === 4 && SHA.test(parts[0]) && parts[1] === '.manga' && SHA.test(parts[2]) && SHA.test(parts[3]);
  }
  private isMangaVersionArtifact(name: string): boolean {
    return name === 'manga-identity.json' || name === 'manifest.json' || name === 'manifest-script-bgra-v2.json' ||
      /^[0-9a-f]{64}\.bin(?:\.sha256)?$/.test(name) || /\.tmp-\d+$/.test(name);
  }
  private async verifyMangaIdentity(dir: string, owner: MangaStorageChapter | undefined): Promise<MangaStorageChapter | undefined> {
    if (owner === undefined || typeof owner !== 'object' || owner === null || Array.isArray(owner)) return undefined;
    if (![owner.sourceId, owner.bookId, owner.chapterId, owner.contentVersion]
      .every(part => typeof part === 'string' && part.trim().length > 0)) return undefined;
    const expected = `${this.root}/images-v2/${await sha256Text(pair(owner))}/.manga/${await sha256Text(owner.chapterId)}/${await sha256Text(owner.contentVersion)}`;
    return dir === expected ? { sourceId: owner.sourceId, bookId: owner.bookId, chapterId: owner.chapterId, contentVersion: owner.contentVersion } : undefined;
  }
  private async recoverMangaOwnerFromManifest(dir: string, entries: string[], current: () => boolean,
    background: boolean): Promise<MangaStorageChapter | undefined> {
    for (const name of ['manifest.json', 'manifest-script-bgra-v2.json']) {
      if (!entries.includes(name)) continue;
      const record = await this.manifest(`${dir}/${name}`, current, false, background);
      if (record?.formatVersion !== 2 || record.manga !== true || record.chapterId === undefined) continue;
      const recovered = await this.verifyMangaIdentity(dir, {
        sourceId: record.sourceId,
        bookId: record.bookId,
        chapterId: record.chapterId,
        contentVersion: record.contentVersion,
      });
      if (recovered !== undefined) return recovered;
    }
    return undefined;
  }
  private async isUnrecoverableCorruptMangaDir(dir: string, current: () => boolean, background: boolean): Promise<boolean> {
    if (!this.isCanonicalMangaVersionDir(dir) || !this.mangaUsable() || !current() || this.busy.size > 0 || this.pins.size > 0) return false;
    const entries = await this.names(dir);
    if (!entries.includes('manga-identity.json')) return false;
    const verified = await this.verifyMangaIdentity(dir, await this.json<MangaStorageChapter>(`${dir}/manga-identity.json`, current, false, background));
    if (verified !== undefined) return false;
    return await this.recoverMangaOwnerFromManifest(dir, entries, current, background) === undefined;
  }
  private async removeEmptyDirIfIdle(dir: string, current: () => boolean): Promise<boolean> {
    if ((await this.names(dir)).length !== 0) return false;
    if (!this.mangaUsable() || !current() || this.busy.size > 0 || this.pins.size > 0) return false;
    try {
      await fileIo.rmdir(dir);
      return true;
    } catch (error) {
      const code = (error as Error & { code?: number | string }).code;
      if (code === NO_ENTRY || code === 'ENOENT') return true;
      if (code === 13900034 || code === 'ENOTEMPTY') return false;
      throw error;
    }
  }
  private async pruneVersionHashDirs(parentDir: string, current: () => boolean): Promise<void> {
    for (const versionHash of await this.names(parentDir)) {
      if (!SHA.test(versionHash)) continue;
      const versionDir = `${parentDir}/${versionHash}`;
      if ((await statIfPresent(versionDir))?.isDirectory() === true) await this.removeEmptyDirIfIdle(versionDir, current);
    }
    await this.removeEmptyDirIfIdle(parentDir, current);
  }
  private async pruneEmptyHashDirectories(current: () => boolean): Promise<void> {
    const v2Root = `${this.root}/images-v2`;
    for (const bookName of await this.names(v2Root)) {
      if (!SHA.test(bookName) || !this.mangaUsable() || !current() || this.busy.size > 0 || this.pins.size > 0) continue;
      const bookDir = `${v2Root}/${bookName}`;
      if ((await statIfPresent(bookDir))?.isDirectory() !== true) continue;
      for (const child of await this.names(bookDir)) {
        const childDir = `${bookDir}/${child}`;
        if ((await statIfPresent(childDir))?.isDirectory() !== true) continue;
        if (child === '.manga') {
          for (const chapterHash of await this.names(childDir)) {
            if (!SHA.test(chapterHash)) continue;
            const chapterDir = `${childDir}/${chapterHash}`;
            if ((await statIfPresent(chapterDir))?.isDirectory() === true) await this.pruneVersionHashDirs(chapterDir, current);
          }
          await this.removeEmptyDirIfIdle(childDir, current);
        } else if (/^[0-9]+$/.test(child)) {
          await this.pruneVersionHashDirs(childDir, current);
        }
      }
      await this.removeEmptyDirIfIdle(bookDir, current);
    }
  }
  private async sampleMangaCapacity(forCache: boolean, background: boolean): Promise<MangaCapacitySnapshot> {
    const revision = this.revision, reservations = this.reservationRevision;
    const capacity = await this.mangaStorageCapacity();
    let budget = Number.MAX_SAFE_INTEGER;
    if (forCache) {
      const files = (await this.getInventory(true, background))
        .filter(file => file.owners.length > 0 || file.external || file.path.includes('/.manga/'));
      const classes = await this.classes(files);
      const counted = Array.from(this.group(files).values()).filter(aliases => aliases.every(file =>
        file.external || file.owners.length === 0 ||
        file.owners.every(item => classes.get(ownerKey(item)) !== 'download')));
      budget = capacity.cacheBudgetBytes - counted.reduce((sum, aliases) => sum + aliases[0].size, 0);
    }
    return { revision, reservations, free: capacity.freeBytes - capacity.systemReserveBytes, budget, forCache };
  }
  private createCapacityCheck(wanted: number, forCache: boolean | (() => Promise<boolean>), background: boolean): MangaEvictionCheck {
    return async (): Promise<(() => boolean) | undefined> => {
      for (let sample = 0; sample < 8 && this.mangaUsable(); sample++) {
        const checkCache = typeof forCache === 'function' ? await forCache() : forCache;
        const latest = await this.sampleMangaCapacity(checkCache, background);
        if (this.mangaUsable() && latest.revision === this.revision && latest.reservations === this.reservationRevision) {
          const fits = latest.free >= wanted + this.reserved && (!latest.forCache || latest.budget >= wanted + this.cachedReserved);
          return fits ? undefined : (): boolean => this.mangaUsable() && latest.revision === this.revision && latest.reservations === this.reservationRevision;
        }
      }
      return undefined;
    };
  }
  private async evictDownloadDerived(scope: MangaStorageScope | undefined, capacity: MangaEvictionCheck | undefined,
    current: () => boolean, background: boolean): Promise<void> {
    if (this.display === undefined || !this.mangaUsable() || !current()) return;
    const candidates = (await this.getInventory(true, background)).filter(file =>
      file.external && file.owners.length === 1 && sameBook(file.owners[0], scope));
    if (candidates.length === 0) return;
    const classes = await this.classes(candidates);
    const groups = new Map<string, { key: string; owner: MangaStorageChapter; mtime: bigint; hasTile: boolean; files: ReadingInventoryFile[] }>();
    for (const file of candidates) {
      const owner = file.owners[0];
      if (classes.get(ownerKey(owner)) !== 'download') continue;
      const name = file.path.slice(file.path.lastIndexOf('/') + 1);
      const tileKey = /^reading-body-manga-([0-9a-f]{64})-/.exec(name)?.[1];
      const sidecarKey = /^manga-display-([0-9a-f]{64})\.json$/.exec(name)?.[1];
      const suffix = tileKey ?? sidecarKey;
      const key = suffix === undefined ? `${ownerKey(owner)}:${file.path}` : `${ownerKey(owner)}:tile:${suffix}`;
      const mtime = /^-?\d+$/.test(file.mtime) ? BigInt(file.mtime) : 0n;
      const existing = groups.get(key);
      if (existing === undefined) groups.set(key, { key, owner, mtime, hasTile: tileKey !== undefined, files: [file] });
      else {
        existing.files.push(file);
        if (tileKey !== undefined) existing.hasTile = true;
        if (mtime > existing.mtime) existing.mtime = mtime;
      }
    }
    const ordered = Array.from(groups.values())
      .sort((a, b) => (a.mtime < b.mtime ? -1 : a.mtime > b.mtime ? 1 : a.key.localeCompare(b.key)));
    for (const group of ordered) {
      if (!this.mangaUsable() || !current() || (capacity !== undefined && await capacity() === undefined)) return;
      if (group.files.some(file => this.display?.isLive(file.path) === true || (!group.hasTile && file.live))) continue;
      const files = this.sortJsonLast(group.files);
      await this.display.remove(group.owner, files, {
        current: (): boolean => this.mangaUsable() && current(),
        capacity, background, onUnlinked: this.onDisplayUnlinked,
      });
    }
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
    const live = file.external
      ? (this.display?.isLive(file.path) ?? file.live)
      : ((file.textOwner !== undefined && this.busy.has(pair(file.textOwner))) ||
        file.owners.some(owner => this.pins.has(ownerKey(owner))));
    return live === file.live ? file : { ...file, live };
  }
  private async getInventory(includeDisplay: boolean = true, background: boolean = true): Promise<ReadingInventoryFile[]> {
    const revision = this.revision;
    let inventory = this.cachedInventory;
    if (inventory === undefined) {
      const internal = await this.scan(false, undefined, background);
      inventory = this.cachedInventory ?? new Map<string, ReadingInventoryFile>();
      if (this.cachedInventory === undefined) {
        for (const file of internal) inventory.set(file.path, file);
        if (this.revision === revision) {
          this.cachedInventory = inventory;
          this.externalInventoryDirty = true;
        }
      }
    }
    if (includeDisplay && this.externalInventoryDirty) {
      const updated = new Map<string, ReadingInventoryFile>();
      for (const [path, file] of inventory) if (!file.external) updated.set(path, file);
      for (const entry of await this.display?.inventory(background) ?? []) {
        const stat = await statIfPresent(entry.path);
        if (stat?.isFile() === true) {
          updated.set(entry.path, {
            path: entry.path,
            owners: entry.owners,
            external: true,
            identityCorrupt: false,
            live: entry.live,
            physicalKey: this.physicalKey(stat),
            mtime: String(stat.mtimeNs),
            size: stat.size,
          });
        }
      }
      if (this.revision === revision && this.cachedInventory === inventory) {
        this.cachedInventory = updated;
        this.externalInventoryDirty = false;
      }
      inventory = updated;
    }
    const result: ReadingInventoryFile[] = [];
    for (const file of inventory.values()) {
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
    const revision = this.revision;
    const result = await authority.classify(owner);
    if (revision === this.revision) this.cachedClasses.set(key, result);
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
      const revision = this.revision;
      const results = await authority.classifyBatch?.(batch) ?? await Promise.all(batch.map(owner => authority.classify(owner)));
      if (results.length !== keys.length) throw new Error('MANGA_CACHE_CLASSIFY_BATCH_INVALID');
      if (revision === this.revision) for (let i = 0; i < keys.length; i++) this.cachedClasses.set(keys[i][0], results[i]);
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
      if (this.closed) throw new Error('MANGA_CACHE_EVICTING');
      const authority = this.authority;
      const epoch = this.restoreEpoch;
      if (this.authorityReadyEpoch !== epoch ||
        this.authorityReadySeq !== this.activeAuthorityReadSeq ||
        this.authorityReadyAuthority !== authority) {
        this.authorityReady = undefined;
      }
      let seq = this.authorityReadySeq;
      let request = this.authorityReady;
      if (request === undefined) {
        seq = ++this.activeAuthorityReadSeq;
        this.authorityReadyEpoch = epoch;
        this.authorityReadySeq = seq;
        this.authorityReadyAuthority = authority;
        let created: Promise<void> | undefined = undefined;
        created = (async (): Promise<void> => {
          const grants = await authority?.pending() ?? [];
          if (this.closed ||
            authority !== this.authority ||
            epoch !== this.restoreEpoch ||
            seq !== this.activeAuthorityReadSeq ||
            this.authorityReady !== created) {
            return;
          }
          this.pending.clear();
          for (const grant of grants) this.pending.set(ownerKey(grant), grant);
          this.restoreBlocked = false;
        })();
        this.authorityReady = created;
        request = created;
      }
      try {
        await request;
        if (this.closed) throw new Error('MANGA_CACHE_EVICTING');
        if (authority !== this.authority || epoch !== this.restoreEpoch || seq !== this.activeAuthorityReadSeq) {
          if (this.authorityReady === request) this.authorityReady = undefined;
          continue;
        }
        return;
      } catch (error) {
        if (this.authorityReady === request) this.authorityReady = undefined;
        if (this.closed) throw new Error('MANGA_CACHE_EVICTING');
        if (authority !== this.authority || epoch !== this.restoreEpoch || seq !== this.activeAuthorityReadSeq) {
          continue;
        }
        throw error;
      }
    }
  }
  async withMangaStorageRestore<T>(restore: () => Promise<T>): Promise<T> {
    this.restoring++; this.restoreEpoch++; this.activeAuthorityReadSeq++; this.revision++;
    this.authorityReady = undefined;
    this.invalidateLedger(true);
    try {
      await Promise.all(this.lanes.map(lane => lane.enqueue(async (): Promise<void> => {})));
      return await this.grants.enqueue(async (): Promise<T> => {
        try { return await restore(); }
        finally {
          this.restoreBlocked = true;
          this.restoreEpoch++;
          this.activeAuthorityReadSeq++;
          this.authorityReady = undefined;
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
      const wanted = bytes + (priority === 'background' ? 32 * MIB : 0);
      const isForCache = async (): Promise<boolean> => kind === 'derived' || await this.classifyOwner(owner) !== 'download';
      const available = async (): Promise<MangaCapacitySnapshot> =>
        this.sampleMangaCapacity(await isForCache(), priority === 'background');
      const fresh = (capacity: MangaCapacitySnapshot): boolean =>
        capacity.revision === this.revision && capacity.reservations === this.reservationRevision;
      const fits = (capacity: MangaCapacitySnapshot): boolean =>
        capacity.free >= wanted + this.reserved && (!capacity.forCache || capacity.budget >= wanted + this.cachedReserved);
      let triedEviction = false;
      let granted = false;
      for (let sample = 0; sample < 8 && this.mangaUsable(); sample++) {
        const capacity = await available();
        if (!this.mangaUsable() || !fresh(capacity)) continue;
        if (fits(capacity)) {
          ordinary = capacity.forCache;
          this.reserved += bytes;
          if (ordinary) this.cachedReserved += bytes;
          this.reservationRevision++;
          granted = true;
          break;
        }
        if (triedEviction) break;
        triedEviction = true;
        await this.grants.enqueue(() => this.evict('capacity', undefined,
          this.createCapacityCheck(wanted, isForCache, priority === 'background'),
          undefined, this.mangaUsable, priority === 'background'));
      }
      if (!granted) throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
    } catch (error) { release(); throw error; }
    let live = true;
    return { release: (): void => {
      if (!live) return;
      live = false; this.reserved -= bytes;
      this.reservationRevision++;
      if (ordinary) this.cachedReserved -= bytes;
      release();
    } };
  }

  async mangaStorageCapacity(): Promise<MangaStorageCapacity> {
    const freeBytes = await this.freeSpace.getFreeBytes(this.volume), totalBytes = await this.freeSpace.getTotalBytes?.(this.volume);
    if (!Number.isSafeInteger(freeBytes) || freeBytes < 0 ||
      (totalBytes !== undefined && (!Number.isSafeInteger(totalBytes) || totalBytes < 0))) throw new Error('MANGA_CACHE_STORAGE_CAPACITY_INVALID');
    const systemReserveBytes = SYSTEM_RESERVE_BYTES;
    const limits = await this.limits();
    const cacheBudgetBytes = Math.min(limits.capacityBytes ?? DEFAULT_MANGA_CACHE_LIMIT_MB * MIB,
      totalBytes === undefined ? Number.MAX_SAFE_INTEGER : Math.max(0, totalBytes - systemReserveBytes));
    return { freeBytes, totalBytes, systemReserveBytes, cacheBudgetBytes };
  }
  async clearMangaRebuildableCache(scope?: MangaStorageScope): Promise<MangaStorageCleanup> {
    await this.readPending();
    return this.grants.enqueue(async (): Promise<MangaStorageCleanup> => {
      if (!this.mangaUsable() || this.authority === undefined) return { deletedBytes: 0, deletedFiles: 0 };
      if (scope === undefined) {
        this.globalCacheEpoch += 1;
      } else {
        const key = pair(scope);
        this.epochs.set(key, (this.epochs.get(key) ?? 0) + 1);
      }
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
    await this.grants.enqueue(async (): Promise<void> => {
      if (reason === 'clear' && scope !== undefined && this.mangaUsable() && this.authority !== undefined) {
        const key = pair(scope);
        this.epochs.set(key, (this.epochs.get(key) ?? 0) + 1);
      }
      await this.evict(reason, scope);
    });
  }
  private async evict(reason: MangaStorageReason, scope?: MangaStorageScope, capacity?: MangaEvictionCheck,
    captured?: Set<string>, current: () => boolean = this.mangaUsable, background: boolean = true): Promise<void> {
    const authority = this.authority;
    if (!this.mangaUsable() || authority === undefined) return;
    let expiry: MangaExpiryGuard | undefined;
    if (reason === 'expiry') {
      const expiryDays = (await this.limits()).expiryDays;
      if (!Number.isSafeInteger(expiryDays) || expiryDays < 1) {
        throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
      }
      expiry = { nowSeconds: Math.floor(Date.now() / 1000), ttlSeconds: expiryDays * 86400 };
    }
    const maintenanceCapacity = reason === 'capacity' && capacity === undefined;
    const effectiveCapacity = maintenanceCapacity ? this.createCapacityCheck(0, true, background) : capacity;
    // Retry already-tombstoned pending grants first. Maintenance capacity runs retry them
    // even when disk space is plentiful so L-P0-4 settles within the same process.
    const attemptedPending = new Set<string>();
    const pendingList = Array.from(this.pending.values());
    for (const pending of pendingList) {
      if (pending === null || !sameBook(pending, scope)) continue;
      if (!this.mangaUsable() || !current()) return;
      if (!maintenanceCapacity && effectiveCapacity !== undefined && await effectiveCapacity() === undefined) return;
      attemptedPending.add(ownerKey(pending));
      await this.deleteOwned(pending, current, expiry, captured, maintenanceCapacity ? undefined : effectiveCapacity, background);
    }
    // Reclaim unleased rebuildable derived PNGs of downloaded chapters by LRU before
    // evicting any original chapter bytes, while leaving downloaded originals untouched.
    if (captured === undefined && (reason === 'capacity' || reason === 'clear')) {
      await this.evictDownloadDerived(scope, effectiveCapacity, current, background);
    }
    const needsCandidates = effectiveCapacity === undefined || await effectiveCapacity() !== undefined;
    if (needsCandidates) {
      for (const owner of await authority.candidates(reason, scope, expiry)) {
        if (!this.mangaUsable() || !current() || (effectiveCapacity !== undefined && await effectiveCapacity() === undefined)) {
          if (!maintenanceCapacity) return;
          break;
        }
        if (attemptedPending.has(ownerKey(owner)) || !sameBook(owner, scope)) continue;
        await this.deleteOwned(owner, current, expiry, captured, effectiveCapacity, background);
      }
    } else if (!maintenanceCapacity) {
      return;
    }
    if (scope !== undefined || !this.mangaUsable() || (capacity !== undefined && await capacity() === undefined)) return;
    await this.display?.clearOrphans?.({
      current: (): boolean => this.mangaUsable() && current(), capacity, background, onUnlinked: this.onDisplayUnlinked,
    });
    if (this.busy.size > 0 || this.pins.size > 0) return;
    const files = await this.getInventory(true, background);
    const groups = Array.from(this.group(files).values());
    const orphaned = groups.filter(aliases => aliases.length === 1).map(aliases => aliases[0])
      .filter(file => {
        if (file.external || file.live || file.identityCorrupt || file.owners.length > 0) return false;
        if (file.path.includes('/.manga/')) return true;
        if (file.textOwner !== undefined || file.path.includes('/.clear/')) return false;
        const name = file.path.slice(file.path.lastIndexOf('/') + 1);
        return /^[0-9a-f]{64}\.bin(?:\.sha256)?$/.test(name) || /\.tmp-\d+$/.test(name);
      });
    await this.unlink(orphaned, (): boolean => this.mangaUsable() && this.busy.size === 0 && this.pins.size === 0, capacity);
    // Clean canonical .manga version directories only when manga-identity.json is still
    // corrupt and no valid manifest can recover ownership.
    const corruptDirs = new Map<string, ReadingInventoryFile[]>();
    const dirHasSharedOrLive = new Set<string>();
    for (const aliases of groups) {
      for (const file of aliases) {
        if (!file.identityCorrupt || file.external || file.owners.length > 0) continue;
        const dir = file.path.slice(0, file.path.lastIndexOf('/'));
        if (!this.isCanonicalMangaVersionDir(dir)) continue;
        if (aliases.length !== 1 || file.live) { dirHasSharedOrLive.add(dir); continue; }
        const list = corruptDirs.get(dir) ?? [];
        list.push(file);
        corruptDirs.set(dir, list);
      }
    }
    for (const [dir, dirFiles] of corruptDirs) {
      if (dirHasSharedOrLive.has(dir)) continue;
      if (!this.mangaUsable() || !current() || (capacity !== undefined && await capacity() === undefined)) return;
      if (!await this.isUnrecoverableCorruptMangaDir(dir, current, background)) continue;
      const artifacts = dirFiles.filter(file => this.isMangaVersionArtifact(file.path.slice(file.path.lastIndexOf('/') + 1)));
      if (artifacts.length > 0) {
        await this.unlink(artifacts, (): boolean => this.mangaUsable() && current() && this.busy.size === 0 && this.pins.size === 0, capacity);
      }
    }
    if (this.mangaUsable() && current() && this.busy.size === 0 && this.pins.size === 0 &&
      (capacity === undefined || await capacity() !== undefined)) {
      await this.pruneEmptyHashDirectories(current);
    }
  }
  async deleteMangaVersion(owner: MangaStorageChapter, current: () => boolean = this.mangaUsable): Promise<boolean> {
    await this.readPending();
    return this.grants.enqueue(() => this.deleteOwned(owner, current));
  }
  private async deleteOwned(owner: MangaStorageChapter, current: () => boolean, expiry?: MangaExpiryGuard,
    captured?: Set<string>, capacity?: MangaEvictionCheck, background: boolean = true): Promise<boolean> {
    const key = ownerKey(owner), authority = this.authority;
    const deferred = (): boolean => {
      if (captured !== undefined) throw new Error('READING_IMAGE_CLEAR_ASSETS_DEFERRED');
      return false;
    };
    if (authority === undefined) return deferred();
    if (!this.mangaUsable() || !current()) return deferred();
    // The display scan can yield to a complete write, including release of its pin.
    // Qualify the inventory and install the pending fence in the same turn.
    let revision = this.revision;
    let files = await this.getInventory(true, background);
    if (this.revision !== revision) {
      revision = this.revision;
      files = await this.getInventory(true, background);
    }
    if (revision !== this.revision || !this.mangaUsable() || !current()) return deferred();
    const owned = files.filter(row => row.owners.some(item => ownerKey(item) === key));
    if (captured !== undefined) {
      if (owned.length === 0) return false;
      if (owned.some(file => !captured.has(this.clearFileProof(file)))) return deferred();
    }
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
    const admitted = (): boolean => this.mangaUsable() && current() && !this.pins.has(key);
    let removed = false;
    try {
      if ((capacity !== undefined && await capacity() === undefined) || !admitted()) return deferred();
      const external = owned.filter(file => file.external);
      if (external.length > 0) {
        if (await this.display?.remove(grant, external, {
          current: admitted, capacity, background, onUnlinked: this.onDisplayUnlinked,
        }) !== true) return deferred();
      }
      removed = await this.unlink(owned.filter(file => !file.external), admitted, capacity);
      if (removed) this.cachedClasses.delete(key);
      return removed || deferred();
    } finally {
      let completed = false;
      try {
        completed = (await authority.complete(grant, removed)) === true;
      } finally {
        if (completed) {
          this.pending.delete(key);
        } else {
          this.pending.set(key, grant);
          if (removed) {
            this.activeAuthorityReadSeq++;
            this.authorityReady = undefined;
          }
        }
      }
    }
  }

  private readonly onDisplayUnlinked = (path: string): void => {
    this.cachedInventory?.delete(path);
    this.revision++;
  };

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
