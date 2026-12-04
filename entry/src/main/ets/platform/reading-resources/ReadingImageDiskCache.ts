import type common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import statfs from '@ohos.file.statvfs';
import cryptoFramework from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import { readerHostFilesDirectory } from '../../common/diagnostics/ReaderPublicFixtureScope';
import { ReadingOfflineMaterializationError } from '../contracts/ReadingOfflineContract';
import { canonicalReadingImageBaseUrl } from '../../common/ReadingImageIdentity';
import type { ReadingGatewayImageCacheIdentity, ReadingGatewayImageChapterIdentity } from '../../common/reading/ReadingFlowTypes';

const MIB = 1024 * 1024;
export const MAX_READING_IMAGE_BYTES = 16 * MIB;
const NO_ENTRY = 13900002;
const NO_SPACE = 13900025;
const SHA = /^[0-9a-f]{64}$/;
const TEXT_OWNER = 'reader-text-images-v2';

export type MangaStorageChapter = { sourceId: string; bookId: string; chapterId: string; contentVersion: string; };
export type MangaStorageClass = 'cache' | 'download' | 'protected' | 'unknown' | 'missing';
export type MangaStorageReason = 'expiry' | 'capacity' | 'clear';
export type MangaStorageScope = { sourceId: string; bookId: string; };
export type MangaStorageCleanup = { deletedBytes: number; deletedFiles: number; };
export type MangaStorageGrant = MangaStorageChapter & { grantToken: string; };
export type MangaStoragePolicy = { status: MangaStorageClass; inUse: boolean; lastReadAt: number | null; };
export type MangaExpiryGuard = { nowSeconds: number; ttlSeconds: number; };
export interface MangaStorageAuthority {
  classify(chapter: MangaStorageChapter): Promise<MangaStorageClass>;
  classifyBatch?(chapters: MangaStorageChapter[]): Promise<MangaStorageClass[]>;
  policy?(chapter: MangaStorageChapter): Promise<MangaStoragePolicy>;
  policyBatch?(chapters: MangaStorageChapter[]): Promise<MangaStoragePolicy[]>;
  candidates(reason: MangaStorageReason, scope?: MangaStorageScope, expiry?: MangaExpiryGuard): Promise<MangaStorageChapter[]>;
  claim(chapter: MangaStorageChapter, expiry?: MangaExpiryGuard): Promise<MangaStorageGrant | undefined>;
  complete(grant: MangaStorageGrant, removed: boolean): Promise<void>;
  pending(): Promise<MangaStorageGrant[]>;
}
export type MangaExternalFile = { path: string; owners: MangaStorageChapter[]; live: boolean; };
export interface MangaExternalStorage {
  inventory(): Promise<MangaExternalFile[]>;
  tracksPublishedFiles?: boolean;
  remove(grant: MangaStorageGrant, files: MangaExternalFile[]): Promise<boolean>;
  removeDerived?(chapter: MangaStorageChapter, files: MangaExternalFile[], current: () => Promise<boolean>): Promise<boolean>;
  clearOrphans?(current?: () => boolean): Promise<number>;
}
export interface MangaWriteReservation { release(): void; }
export type MangaInventoryFile = MangaExternalFile & {
  size: number;
  physicalKey: string;
  mtime: string;
  external: boolean;
  identityCorrupt?: boolean;
};
export type SharedDownloadStoragePolicy = { capacityBytes: number; expiryDays: number; };
export type ReadingTextStorageChapter = { sourceId: string; bookId: string; chapterIndex: number; };
export type ReadingTextStorageImageChapter = ReadingTextStorageChapter & { contentBytes: number; cachedAtSeconds?: number; };
export type ReadingTextStoragePolicy = { retained: boolean; inUse: boolean; };
export type ReadingImageStorageSummary = { totalBytes: number; retainedBytes: number; automaticBytes: number;
  cleanableBytes?: number; availableBytes?: number; classificationKnown: boolean; };
export type ReadingImageCleanupFile = { path: string; physicalKey: string; size: number; mtime: string;
  textOwner?: ReadingTextStorageChapter; };
export type ReadingInventoryFile = MangaInventoryFile & { textOwner?: ReadingTextStorageChapter; };
export type ReadingImageCleanupInventory = { files: ReadingImageCleanupFile[]; };
export type ReadingImageStorageSnapshot = { files: ReadingInventoryFile[]; writeRevision: number;
  hostImageChapters: ReadingTextStorageImageChapter[]; protectedChapters: ReadingTextStorageChapter[]; };

export interface ReadingImageFreeSpaceProbe {
  getFreeBytes(path: string): Promise<number>;
  getTotalBytes?(path: string): Promise<number | undefined>;
}

export class HarmonyReadingImageFreeSpaceProbe implements ReadingImageFreeSpaceProbe {
  async getFreeBytes(path: string): Promise<number> {
    return statfs.getFreeSize(path);
  }
  async getTotalBytes(path: string): Promise<number | undefined> {
    if (typeof statfs.getTotalSize !== 'function') return undefined;
    return statfs.getTotalSize(path);
  }
}

export type MangaStorageCapacity = {
  freeBytes: number;
  totalBytes: number | undefined;
  systemReserveBytes: number;
  cacheBudgetBytes: number;
  originalBudgetBytes: number;
  derivedBudgetBytes: number;
};

type CachePriority = { priority?: 'foreground' | 'background'; };
export type ReadingImageCacheIdentity = ReadingGatewayImageCacheIdentity & CachePriority;
export type ReadingImageChapterIdentity = ReadingGatewayImageChapterIdentity & CachePriority;

/** One canonical identity form shared by projection, requests, and disk keys. */
export type ReadingImageChapterManifest = {
  manga?: boolean;
  mangaCacheProfile?: string;
  chapterId?: string;
  cacheOwner?: string;
  resourceDigests?: Record<string, string>;
  formatVersion: number;
  sourceId: string;
  bookId: string;
  chapterIndex: number;
  contentVersion: string;
  resourceHashes: string[];
  completedAt: number;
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

export async function readMangaAtomicPayload(path: string, expectedBytes: number, maximumBytes: number,
  current: () => boolean, metadata: AtomicPayloadMetadata = false): Promise<Uint8Array> {
  const reader = mangaAtomicPayloadReader;
  if (reader === undefined) throw new Error('MANGA_ATOMIC_READER_UNAVAILABLE');
  return reader(path, expectedBytes, maximumBytes, current, metadata);
}

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const hash = cryptoFramework.createMd('SHA256');
  await hash.update({ data: bytes });
  const alphabet = '0123456789abcdef';
  let output = '';
  for (const byte of (await hash.digest()).data) output += alphabet[byte >> 4] + alphabet[byte & 15];
  return output;
}
export function sha256Text(text: string): Promise<string> { return sha256Bytes(new util.TextEncoder().encodeInto(text)); }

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
  return readMangaAtomicPayload(path, stat.size, metadata === 'text-manifest' ? stat.size : maximum, current, metadata);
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

function bookKey(sourceId: string, bookId: string): string { return JSON.stringify([sourceId, bookId]); }
function mangaKey(chapter: MangaStorageChapter): string {
  return JSON.stringify([chapter.sourceId, chapter.bookId, chapter.chapterId, chapter.contentVersion]);
}
function textKey(chapter: ReadingTextStorageChapter): string {
  return JSON.stringify([chapter.sourceId, chapter.bookId, chapter.chapterIndex]);
}
function mangaOwner(identity: ReadingImageChapterIdentity): MangaStorageChapter | undefined {
  if (identity.chapterId === undefined || identity.mangaDecodeRevision === undefined) return undefined;
  return { sourceId: identity.sourceId, bookId: identity.bookId, chapterId: identity.chapterId, contentVersion: identity.contentVersion };
}
function profile(revision?: string): string | undefined {
  if (revision === 'bytes-v1') return 'script-bgra-v2';
  if (revision === undefined || revision === 'identity-v1') return undefined;
  throw new Error('MANGA_CACHE_PROFILE_REQUIRED');
}
function manifestName(revision?: string): string {
  const value = profile(revision);
  return value === undefined ? 'manifest.json' : `manifest-${value}.json`;
}
function textIdentity(value: ReadingImageChapterManifest): boolean {
  return value.manga !== true && (value.cacheOwner === TEXT_OWNER || value.formatVersion === 1 || value.formatVersion === 2);
}
function matches(manifest: ReadingImageChapterManifest, chapter: ReadingImageChapterIdentity): boolean {
  return manifest.sourceId === chapter.sourceId && manifest.bookId === chapter.bookId &&
    manifest.contentVersion === chapter.contentVersion && (mangaOwner(chapter) === undefined ?
      manifest.chapterIndex === chapter.chapterIndex : manifest.chapterId === chapter.chapterId);
}
async function resourceHash(identity: ReadingImageCacheIdentity, legacy: boolean = false): Promise<string> {
  const base = canonicalReadingImageBaseUrl(identity.baseUrl) ?? '';
  if (identity.resourceRef !== undefined) {
    const variant = profile(identity.mangaDecodeRevision);
    return sha256Text(variant === undefined || legacy ? JSON.stringify(['manga-resource-v1', identity.contentVersion, identity.resourceRef]) :
      JSON.stringify(['manga-resource-v2', variant, identity.contentVersion, identity.resourceRef]));
  }
  return sha256Text(legacy ? `${identity.contentVersion}\u0000${identity.imageUrl}\u0000${base}` :
    JSON.stringify([identity.contentVersion, identity.imageUrl, base]));
}
function validChapter(chapter: ReadingImageChapterIdentity): void {
  if (!Number.isSafeInteger(chapter.chapterIndex) || chapter.chapterIndex < 0 ||
    ![chapter.sourceId, chapter.bookId, chapter.contentVersion].every(value => typeof value === 'string' && value.trim().length > 0))
    throw new Error('READING_IMAGE_IDENTITY_INVALID');
  profile(chapter.mangaDecodeRevision);
}
interface StoragePolicyFile { version: number; limitMb?: number; cleanupAfterDays: number; }
interface BookWork { lane: AsyncSerialLane; active: number; }

/** A versioned hash layout, with text ownership and Core-authorized manga eviction. */
export class ReadingImageDiskCache {
  private readonly context: common.UIAbilityContext;
  private readonly freeSpace: ReadingImageFreeSpaceProbe;
  private readonly writes: AsyncSerialLane[] = [new AsyncSerialLane(), new AsyncSerialLane()];
  private readonly policyLane: AsyncSerialLane = new AsyncSerialLane();
  private readonly books: Map<string, BookWork> = new Map<string, BookWork>();
  private readonly epochs: Map<string, number> = new Map<string, number>();
  private readonly pins: Map<string, number> = new Map<string, number>();
  private readonly evicting: Map<string, MangaStorageGrant> = new Map<string, MangaStorageGrant>();
  private readonly claiming: Set<string> = new Set<string>();
  private authority: MangaStorageAuthority | undefined;
  private external: MangaExternalStorage | undefined;
  private policy: Promise<StoragePolicyFile> | undefined;
  private pendingRead: Promise<void> | undefined;
  private restored: number = 0;
  private restorationInProgress: number = 0;
  private restoreBlocked: boolean = false;
  private closed: boolean = false;
  private serial: number = 0;
  private revision: number = 0;
  private reserved: number = 0;
  private cacheReserved: number = 0;

  constructor(context: common.UIAbilityContext, freeSpace: ReadingImageFreeSpaceProbe = new HarmonyReadingImageFreeSpaceProbe()) {
    this.context = context;
    this.freeSpace = freeSpace;
  }

  private root(version: number = 2): string { return `${readerHostFilesDirectory(this.context.filesDir)}/reader-offline/images-v${version}`; }
  private current(): boolean { return !this.closed && this.restorationInProgress === 0 && !this.restoreBlocked; }
  captureValidity(sourceId: string, bookId: string, current?: () => boolean): () => boolean {
    const key = bookKey(sourceId, bookId), epoch = this.epochs.get(key), restore = this.restored;
    return (): boolean => this.current() && this.epochs.get(key) === epoch && restore === this.restored && current?.() !== false;
  }
  close(): void { this.closed = true; this.revision++; }
  trimVerifiedDigests(): void { /* Each read verifies its own digest; no process-local proofs. */ }
  private async bookDirectory(sourceId: string, bookId: string, version: number = 2): Promise<string> {
    return `${this.root(version)}/${await sha256Text(version === 2 ? bookKey(sourceId, bookId) : `${sourceId}\u0000${bookId}`)}`;
  }
  private async mangaDirectory(chapter: MangaStorageChapter): Promise<string> {
    return `${await this.bookDirectory(chapter.sourceId, chapter.bookId)}/.manga/${await sha256Text(chapter.chapterId)}/${await sha256Text(chapter.contentVersion)}`;
  }
  private async directory(chapter: ReadingImageChapterIdentity, ordinal: boolean = false, version: number = 2): Promise<string> {
    const owner = mangaOwner(chapter);
    if (owner !== undefined && !ordinal) return this.mangaDirectory(owner);
    const path = `${await this.bookDirectory(chapter.sourceId, chapter.bookId, version)}/${chapter.chapterIndex}`;
    return version === 1 ? path : `${path}/${await sha256Text(chapter.contentVersion)}`;
  }
  private async write(path: string, bytes: Uint8Array, current: () => boolean): Promise<void> {
    const serial = ++this.serial;
    this.revision++;
    try {
      await this.writes[serial % 2].enqueue(async (): Promise<void> => {
        await ensureDirectory(path.substring(0, path.lastIndexOf('/')));
        await publishBytes(path, `${path}.tmp-${serial}`, bytes, current);
      });
    } finally { this.revision++; }
  }
  private json(path: string, value: object, current: () => boolean): Promise<void> {
    return this.write(path, new util.TextEncoder().encodeInto(JSON.stringify(value)), current);
  }
  private async readJson<T>(path: string, current: () => boolean, text: boolean = false): Promise<T | undefined> {
    const raw = await readBounded(path, text ? 64 * MIB : 2 * MIB, current, text ? 'text-manifest' : true);
    if (raw === undefined) return undefined;
    try { return JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(raw)) as T; }
    catch (_) { return undefined; }
  }
  private async manifest(path: string, current: () => boolean, text: boolean): Promise<ReadingImageChapterManifest | undefined> {
    const value = await this.readJson<ReadingImageChapterManifest>(path, current, text);
    if (value === undefined || (value.formatVersion !== 1 && value.formatVersion !== 2) ||
      typeof value.sourceId !== 'string' || typeof value.bookId !== 'string' || typeof value.contentVersion !== 'string' ||
      !Number.isSafeInteger(value.chapterIndex) || value.chapterIndex < 0 || !Array.isArray(value.resourceHashes) ||
      !value.resourceHashes.every(hash => typeof hash === 'string' && SHA.test(hash))) return undefined;
    return value;
  }
  private async bookWork<T>(source: string, book: string, work: () => Promise<T>): Promise<T> {
    const key = bookKey(source, book);
    const lane: BookWork = this.books.get(key) ?? { lane: new AsyncSerialLane(), active: 0 };
    lane.active++; this.books.set(key, lane);
    try { return await lane.lane.enqueue(work); }
    finally { if (--lane.active === 0) this.books.delete(key); }
  }

  private async resourceWork<T>(identity: ReadingImageChapterIdentity, current: () => boolean,
    work: (directory: string, owner?: MangaStorageChapter) => Promise<T>): Promise<T> {
    validChapter(identity);
    const owner = mangaOwner(identity);
    if (owner !== undefined) await this.loadPending();
    const unpin = owner === undefined ? undefined : this.pinMangaChapter(owner);
    try {
      return await this.bookWork(identity.sourceId, identity.bookId, async (): Promise<T> => {
        assertOperationCurrent(current);
        await this.finishClears(identity.sourceId, identity.bookId);
        return work(await this.directory(identity), owner);
      });
    } finally { unpin?.(); }
  }

  async loadResource(identity: ReadingImageCacheIdentity, current: () => boolean = this.captureValidity(identity.sourceId, identity.bookId)): Promise<Uint8Array | undefined> {
    return this.resourceWork(identity, current, async (directory: string, owner?: MangaStorageChapter): Promise<Uint8Array | undefined> => {
      const hash = await resourceHash(identity);
      const path = `${directory}/${hash}.bin`;
      const marker = await this.marker(identity.sourceId, identity.bookId);
      const legacyRevoked = await fileIo.access(`${marker}.legacy-revoked`) ||
        await fileIo.access(`${marker}.chapter-${identity.chapterIndex}.revoked`);
      if (owner !== undefined || !legacyRevoked || await this.ownsText(directory, hash, identity, current)) {
        const bytes = await this.readResource(path, directory, hash, identity, current);
        if (bytes !== undefined) return bytes;
      }
      if (owner !== undefined) {
        const ordinal = await this.directory(identity, true);
        const manifest = await this.manifest(`${ordinal}/${manifestName(identity.mangaDecodeRevision)}`, current, false);
        if (manifest?.manga === true && matches(manifest, identity) && manifest.resourceHashes.includes(hash)) {
          const old = await this.readResource(`${ordinal}/${hash}.bin`, ordinal, hash, identity, current);
          if (old !== undefined) { await this.store(directory, hash, identity, owner, old, current); return old; }
        }
        if (profile(identity.mangaDecodeRevision) !== undefined) {
          const oldHash = await resourceHash(identity, true);
          if (await fileIo.access(`${directory}/${oldHash}.bin`) || await fileIo.access(`${ordinal}/${oldHash}.bin`))
            throw new Error('READING_IMAGE_REPROCESS_REQUIRED');
        }
        return undefined;
      }
      if (legacyRevoked || identity.resourceRef !== undefined ||
        identity.imageUrl.includes('\u0000') || (canonicalReadingImageBaseUrl(identity.baseUrl) ?? '').includes('\u0000')) return undefined;
      const legacy = await this.directory(identity, true, 1), legacyHash = await resourceHash(identity, true);
      const legacyManifest = await this.manifest(`${legacy}/manifest.json`, current, true);
      if (legacyManifest?.formatVersion !== 1 || !textIdentity(legacyManifest) || !matches(legacyManifest, identity) ||
        !legacyManifest.resourceHashes.includes(legacyHash)) return undefined;
      const bytes = await readBounded(`${legacy}/${legacyHash}.bin`, MAX_READING_IMAGE_BYTES, current);
      if (bytes !== undefined) await this.store(directory, hash, identity, undefined, bytes, current);
      return bytes;
    });
  }

  private async readResource(path: string, directory: string, hash: string, identity: ReadingImageCacheIdentity,
    current: () => boolean): Promise<Uint8Array | undefined> {
    const bytes = await readBounded(path, MAX_READING_IMAGE_BYTES, current);
    if (bytes === undefined || identity.resourceRef === undefined) return bytes;
    const manifest = await this.manifest(`${directory}/${manifestName(identity.mangaDecodeRevision)}`, current, false);
    const sidecar = await readBounded(`${path}.sha256`, 64, current, true);
    const digest = manifest?.manga === true && matches(manifest, identity) && manifest.resourceHashes.includes(hash) ?
      manifest.resourceDigests?.[hash] : sidecar === undefined ? undefined : util.TextDecoder.create('utf-8').decodeToString(sidecar);
    if (digest === undefined || !SHA.test(digest) || await sha256Bytes(bytes) !== digest)
      throw new Error('MANGA_CACHE_RESOURCE_CORRUPT');
    assertOperationCurrent(current);
    return bytes;
  }

  private async ownsText(directory: string, hash: string, identity: ReadingImageChapterIdentity, current: () => boolean): Promise<boolean> {
    for (const name of ['text-identity.json', 'manifest.json']) {
      const item = await this.manifest(`${directory}/${name}`, current, true);
      if (item !== undefined && textIdentity(item) && matches(item, identity) && item.resourceHashes.includes(hash)) return true;
    }
    return false;
  }

  private async store(directory: string, hash: string, identity: ReadingImageCacheIdentity, owner: MangaStorageChapter | undefined,
    bytes: Uint8Array, current: () => boolean): Promise<void> {
    if ((await this.freeSpace.getFreeBytes(this.context.filesDir)) < bytes.length + 16 * MIB)
      throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
    const path = `${directory}/${hash}.bin`;
    if (owner !== undefined) {
      await this.json(`${directory}/manga-identity.json`, owner, current);
      await this.write(`${path}.sha256`, new util.TextEncoder().encodeInto(await sha256Bytes(bytes)), current);
    } else {
      const previous = await this.manifest(`${directory}/text-identity.json`, current, true);
      const hashes = previous !== undefined && matches(previous, identity) ? previous.resourceHashes.slice() : [];
      if (!hashes.includes(hash)) {
        hashes.push(hash);
        await this.json(`${directory}/text-identity.json`, this.metadata(identity, hashes, false), current);
      }
    }
    await this.write(path, bytes, current);
  }

  async storeResource(identity: ReadingImageCacheIdentity, bytes: Uint8Array,
    current: () => boolean = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    if (bytes.length < 1 || bytes.length > MAX_READING_IMAGE_BYTES) throw new Error('READING_IMAGE_BYTE_BUDGET');
    const owner = mangaOwner(identity);
    const reservation = owner === undefined ? undefined : await this.reserveExternalWrite(owner, bytes.length + 65536, identity.priority);
    try {
      await this.resourceWork(identity, current, async (directory: string): Promise<void> => {
        await this.store(directory, await resourceHash(identity), identity, owner, bytes.slice(), current);
      });
    } finally { reservation?.release(); }
  }

  async removeResource(identity: ReadingImageCacheIdentity, current: () => boolean = this.captureValidity(identity.sourceId, identity.bookId)): Promise<void> {
    await this.resourceWork(identity, current, async (directory: string): Promise<void> => {
      const hash = await resourceHash(identity), path = `${directory}/${hash}.bin`;
      this.revision++;
      await unlinkIfPresent(path); await unlinkIfPresent(`${path}.sha256`);
      if (identity.resourceRef === undefined) {
        const legacy = await this.directory(identity, true, 1);
        const manifest = await this.manifest(`${legacy}/manifest.json`, current, true);
        const oldHash = await resourceHash(identity, true);
        if (manifest !== undefined && textIdentity(manifest) && matches(manifest, identity) && manifest.resourceHashes.includes(oldHash))
          await unlinkIfPresent(`${legacy}/${oldHash}.bin`);
      }
      this.revision++;
    });
  }

  private metadata(chapter: ReadingImageChapterIdentity, hashes: string[], manga: boolean,
    digests?: Record<string, string>): ReadingImageChapterManifest {
    return { formatVersion: 2, sourceId: chapter.sourceId, bookId: chapter.bookId, chapterIndex: chapter.chapterIndex,
      chapterId: manga ? chapter.chapterId : undefined, contentVersion: chapter.contentVersion, resourceHashes: hashes,
      completedAt: Date.now(), manga: manga ? true : undefined, cacheOwner: manga ? undefined : TEXT_OWNER,
      mangaCacheProfile: profile(chapter.mangaDecodeRevision), resourceDigests: digests };
  }

  async markChapterComplete(chapter: ReadingImageChapterIdentity, resources: ReadingImageCacheIdentity[],
    current: () => boolean = this.captureValidity(chapter.sourceId, chapter.bookId)): Promise<void> {
    const manga = mangaOwner(chapter);
    const reservation = manga === undefined ? undefined : await this.reserveExternalWrite(manga, resources.length * 220 + 65536, chapter.priority);
    try {
      await this.resourceWork(chapter, current, async (directory: string): Promise<void> => {
        const hashes = new Set<string>();
        const digests: Record<string, string> = {};
        for (const resource of resources) {
          if (resource.sourceId !== chapter.sourceId || resource.bookId !== chapter.bookId || resource.chapterIndex !== chapter.chapterIndex ||
            resource.chapterId !== chapter.chapterId || resource.contentVersion !== chapter.contentVersion ||
            resource.mangaDecodeRevision !== chapter.mangaDecodeRevision || (manga === undefined) !== (resource.resourceRef === undefined))
            throw new Error('READING_IMAGE_IDENTITY_INVALID');
          const hash = await resourceHash(resource);
          const path = `${directory}/${hash}.bin`;
          if (manga !== undefined) {
            const bytes = await readBounded(path, MAX_READING_IMAGE_BYTES, current);
            if (bytes === undefined) throw new Error('READING_IMAGE_MISSING');
            digests[hash] = await sha256Bytes(bytes);
          } else if (!(await statIfPresent(path))?.isFile()) throw new Error('READING_IMAGE_MISSING');
          hashes.add(hash);
        }
        if (manga !== undefined) await this.json(`${directory}/manga-identity.json`, manga, current);
        await this.json(`${directory}/${manifestName(chapter.mangaDecodeRevision)}`,
          this.metadata(chapter, Array.from(hashes).sort(), manga !== undefined, manga === undefined ? undefined : digests), current);
      });
    } finally { reservation?.release(); }
  }

  async isChapterComplete(chapter: ReadingImageChapterIdentity): Promise<boolean> {
    const current = this.captureValidity(chapter.sourceId, chapter.bookId);
    return this.resourceWork(chapter, current, async (directory: string, owner?: MangaStorageChapter): Promise<boolean> => {
      const filename = manifestName(chapter.mangaDecodeRevision);
      const locations = owner === undefined ? [directory] : [directory, await this.directory(chapter, true)];
      for (const candidate of locations) {
        const manifest = await this.manifest(`${candidate}/${filename}`, current, owner === undefined);
        if (manifest === undefined || manifest.formatVersion !== 2 || !matches(manifest, chapter) ||
          (manifest.manga === true) !== (owner !== undefined)) continue;
        let intact = true;
        for (const hash of manifest.resourceHashes) {
          const path = `${candidate}/${hash}.bin`;
          const bytes = owner === undefined ? undefined : await readBounded(path, MAX_READING_IMAGE_BYTES, current);
          intact = owner === undefined ? (await statIfPresent(path))?.isFile() === true :
            bytes !== undefined && manifest.resourceDigests?.[hash] === await sha256Bytes(bytes);
          if (!intact) break;
        }
        if (intact) return true;
      }
      return false;
    });
  }

  private marker(source: string, book: string): Promise<string> {
    return sha256Text(bookKey(source, book)).then(hash => `${this.root()}/.clear/${hash}.pending`);
  }
  private names(path: string): Promise<string[]> {
    return statIfPresent(path).then(stat => stat?.isDirectory() === true ? fileIo.listFile(path) : []);
  }
  async clearBook(source: string, book: string, manga: boolean = false): Promise<void> {
    if (!manga) await this.clearText(source, book);
    await this.maintainMangaStorage('clear', { sourceId: source, bookId: book });
  }
  async clearChapter(source: string, book: string, index: number, captured?: ReadingImageCleanupFile[],
    current?: () => boolean): Promise<void> {
    if (!Number.isSafeInteger(index) || index < 0) throw new Error('READING_IMAGE_IDENTITY_INVALID');
    await this.clearText(source, book, index, captured, current);
  }
  private async clearText(source: string, book: string, index?: number, captured?: ReadingImageCleanupFile[],
    current: () => boolean = (): boolean => !this.closed): Promise<void> {
    const key = bookKey(source, book);
    this.epochs.set(key, (this.epochs.get(key) ?? 0) + 1);
    await this.bookWork(source, book, async (): Promise<void> => {
      assertOperationCurrent(current);
      const marker = await this.marker(source, book);
      if (captured !== undefined) {
        if (index === undefined) throw new Error('READING_IMAGE_IDENTITY_INVALID');
        const target: ReadingTextStorageChapter = { sourceId: source, bookId: book, chapterIndex: index };
        for (const file of captured) {
          assertOperationCurrent(current);
          if (file.textOwner !== undefined && textKey(file.textOwner) === textKey(target) && await this.sameFile(file)) {
            this.revision++; await unlinkIfPresent(file.path);
          }
        }
        return;
      }
      const pending = index === undefined ? marker : `${marker}.chapter-${index}`;
      await this.write(pending, Uint8Array.of(1), current);
      await this.finishClears(source, book);
    });
  }
  private async finishClears(source: string, book: string): Promise<void> {
    const marker = await this.marker(source, book), root = `${this.root()}/.clear`, name = marker.substring(root.length + 1);
    const entries = await this.names(root);
    for (const item of entries) {
      if (item !== name && (!item.startsWith(`${name}.chapter-`) || !/^[0-9]+$/.test(item.slice(name.length + 9)))) continue;
      const index = item === name ? undefined : Number(item.slice(name.length + 9));
      const current = (): boolean => !this.closed;
      const files = (await this.scan()).filter(file => file.textOwner?.sourceId === source && file.textOwner?.bookId === book &&
        (index === undefined || file.textOwner.chapterIndex === index));
      // Preserve ownership metadata until every admitted payload is unlinked.
      files.sort((left, right) => Number(left.path.endsWith('.json')) - Number(right.path.endsWith('.json')));
      for (const file of files) if (await this.sameFile(file)) {
        this.revision++; await unlinkIfPresent(file.path);
      }
      await this.write(item === name ? `${marker}.legacy-revoked` : `${root}/${item}.revoked`, Uint8Array.of(1), current);
      await unlinkIfPresent(`${root}/${item}`);
    }
  }

  private size(path: string, stat: fileIo.Stat, owners: MangaStorageChapter[], external: boolean, live: boolean,
    textOwner?: ReadingTextStorageChapter, identityCorrupt: boolean = false): ReadingInventoryFile {
    return { path, physicalKey: String(stat.ino), size: stat.size, mtime: String(stat.mtimeNs), owners,
      external, live, textOwner, identityCorrupt };
  }
  private async sameFile(file: ReadingImageCleanupFile): Promise<boolean> {
    const stat = await statIfPresent(file.path);
    return stat?.isFile() === true && String(stat.ino) === file.physicalKey && stat.size === file.size && String(stat.mtimeNs) === file.mtime;
  }
  private async scan(): Promise<ReadingInventoryFile[]> {
    const files: ReadingInventoryFile[] = [];
    for (const root of [this.root(), this.root(1)]) await this.visit(root, files, 0);
    for (const file of await this.external?.inventory() ?? []) {
      const stat = await statIfPresent(file.path);
      if (stat?.isFile() === true) files.push(this.size(file.path, stat, file.owners, true, file.live));
    }
    return files;
  }
  private async visit(directory: string, files: ReadingInventoryFile[], depth: number): Promise<void> {
    if (depth > 5) return;
    const names = await this.names(directory);
    const current = (): boolean => !this.closed;
    let manga: MangaStorageChapter | undefined, invalid = false;
    if (names.includes('manga-identity.json')) {
      manga = await this.readJson<MangaStorageChapter>(`${directory}/manga-identity.json`, current);
      if (manga === undefined || ![manga.sourceId, manga.bookId, manga.chapterId, manga.contentVersion].every(value =>
        typeof value === 'string' && value.length > 0) || await this.mangaDirectory(manga) !== directory) {
        invalid = true; manga = undefined;
      }
    }
    const owned: Map<string, ReadingTextStorageChapter> = new Map<string, ReadingTextStorageChapter>();
    if (manga === undefined && !directory.includes('/.manga/')) {
      for (const name of names.filter(item => ['manifest.json', 'text-identity.json', 'manifest-script-bgra-v2.json'].includes(item))) {
        const manifest = await this.manifest(`${directory}/${name}`, current, name !== 'manifest-script-bgra-v2.json');
        if (manifest === undefined) continue;
        const expected = await this.directory(manifest, true, manifest.formatVersion);
        if (directory !== expected) continue;
        if (manifest.manga === true && manifest.chapterId !== undefined) {
          manga = { sourceId: manifest.sourceId, bookId: manifest.bookId, chapterId: manifest.chapterId, contentVersion: manifest.contentVersion };
        } else if (textIdentity(manifest)) {
          const text: ReadingTextStorageChapter = { sourceId: manifest.sourceId, bookId: manifest.bookId, chapterIndex: manifest.chapterIndex };
          owned.set(name, text);
          for (const hash of manifest.resourceHashes) owned.set(`${hash}.bin`, text);
        }
      }
    }
    for (const name of names) {
      const path = `${directory}/${name}`, stat = await statIfPresent(path);
      if (stat?.isDirectory() === true) await this.visit(path, files, depth + 1);
      else if (stat?.isFile() === true) files.push(this.size(path, stat, manga === undefined ? [] : [manga], false, false, owned.get(name), invalid));
    }
  }

  async captureReadingStorageInventory(): Promise<ReadingImageStorageSnapshot> {
    const before = this.revision, files = await this.scan();
    const chapters = new Map<string, ReadingTextStorageImageChapter>();
    const protectedChapters: ReadingTextStorageChapter[] = [];
    const physical = new Set<string>();
    for (const file of files) {
      const owner = file.textOwner;
      if (owner === undefined || physical.has(file.physicalKey)) continue;
      physical.add(file.physicalKey);
      const key = textKey(owner);
      const entry: ReadingTextStorageImageChapter = chapters.get(key) ?? {
        sourceId: owner.sourceId, bookId: owner.bookId, chapterIndex: owner.chapterIndex, contentBytes: 0,
      };
      entry.contentBytes += file.size;
      entry.cachedAtSeconds = Math.max(entry.cachedAtSeconds ?? 0, Math.floor(Number(file.mtime) / 1000000000));
      chapters.set(key, entry);
      if (file.live || this.books.has(bookKey(owner.sourceId, owner.bookId))) protectedChapters.push(owner);
    }
    return { files, writeRevision: before, hostImageChapters: Array.from(chapters.values()), protectedChapters };
  }
  isReadingStorageInventoryCurrent(snapshot: ReadingImageStorageSnapshot): boolean {
    return !this.closed && snapshot.writeRevision === this.revision;
  }
  hasUnattributedReadingStorageFiles(snapshot: ReadingImageStorageSnapshot): boolean {
    return snapshot.files.some(file => file.owners.length === 0 && file.textOwner === undefined && !file.path.includes('/.clear/'));
  }
  async readingStorageBookIndex(snapshot: ReadingImageStorageSnapshot): Promise<Map<string, number | undefined>> {
    const items: Map<string, number | undefined> = new Map<string, number | undefined>();
    const physical = new Set<string>();
    for (const file of snapshot.files) {
      if (physical.has(file.physicalKey)) continue;
      physical.add(file.physicalKey);
      for (const owner of file.textOwner === undefined ? file.owners : [file.textOwner]) {
        const key = bookKey(owner.sourceId, owner.bookId);
        items.set(key, (items.get(key) ?? 0) + file.size);
      }
    }
    return items;
  }
  async readingStorageSummary(snapshot: ReadingImageStorageSnapshot,
    textPolicy: (chapter: ReadingTextStorageChapter) => ReadingTextStoragePolicy | undefined): Promise<ReadingImageStorageSummary> {
    let totalBytes = 0, retainedBytes = 0, cleanableBytes = 0, classificationKnown = true;
    const groups: Map<string, ReadingInventoryFile[]> = new Map<string, ReadingInventoryFile[]>();
    for (const file of snapshot.files) {
      const group = groups.get(file.physicalKey) ?? [];
      group.push(file); groups.set(file.physicalKey, group);
    }
    const protectedKeys = new Set(snapshot.protectedChapters.map(textKey));
    for (const group of groups.values()) {
      let retained = false, cleanable = true;
      const size = Math.max(...group.map(file => file.size));
      for (const file of group) {
        if (file.textOwner !== undefined) {
          const policy = textPolicy(file.textOwner);
          if (policy === undefined) classificationKnown = false;
          retained = retained || policy?.retained === true;
          cleanable = cleanable && !file.live && policy?.retained === false && !policy.inUse && !protectedKeys.has(textKey(file.textOwner));
        } else if (file.owners.length > 0) {
          for (const owner of file.owners) {
            const status = await this.authority?.classify(owner);
            if (status === undefined || status === 'missing' || status === 'unknown') classificationKnown = false;
            retained = retained || (!file.external && status === 'download');
            cleanable = cleanable && !file.live && status === 'cache' && !this.pins.has(mangaKey(owner));
          }
        } else {
          cleanable = false;
          if (!file.path.includes('/.clear/')) classificationKnown = false;
        }
      }
      totalBytes += size;
      if (retained) retainedBytes += size;
      else if (cleanable) cleanableBytes += size;
    }
    return { totalBytes, retainedBytes, automaticBytes: totalBytes - retainedBytes, classificationKnown,
      cleanableBytes: this.isReadingStorageInventoryCurrent(snapshot) ? cleanableBytes : undefined,
      availableBytes: await this.freeSpace.getFreeBytes(this.context.filesDir) };
  }
  async readingStorageCleanupReceipt(before: ReadingImageCleanupInventory): Promise<MangaStorageCleanup> {
    const after = await this.scan(), retained = new Set(after.map(file => file.physicalKey)), deleted = new Set<string>();
    let deletedBytes = 0, deletedFiles = 0;
    for (const file of before.files) {
      if (await this.sameFile(file)) continue;
      deletedFiles++;
      if (!retained.has(file.physicalKey) && !deleted.has(file.physicalKey)) { deletedBytes += file.size; deleted.add(file.physicalKey); }
    }
    return { deletedBytes, deletedFiles };
  }

  setMangaStorageAuthority(authority: MangaStorageAuthority): void { this.authority = authority; this.pendingRead = undefined; }
  setMangaExternalStorage(storage: MangaExternalStorage): void { this.external = storage; this.revision++; }
  async recordMangaDisplayPublication(_files?: MangaExternalFile[]): Promise<void> { this.revision++; }
  private async loadPending(): Promise<void> {
    if (this.pendingRead === undefined) {
      const authority = this.authority;
      this.pendingRead = (async (): Promise<void> => {
        const pending = await authority?.pending() ?? [];
        if (authority !== this.authority) return;
        this.evicting.clear();
        for (const grant of pending) this.evicting.set(mangaKey(grant), grant);
      })();
    }
    const pending = this.pendingRead;
    try { await pending; }
    catch (error) { if (this.pendingRead === pending) this.pendingRead = undefined; throw error; }
  }
  async withMangaStorageRestore<T>(restore: () => Promise<T>): Promise<T> {
    this.restorationInProgress++; this.restored++; this.revision++;
    try {
      return await this.policyLane.enqueue(async (): Promise<T> => {
        const books = Array.from(this.books.values());
        await Promise.all(books.map(book => book.lane.enqueue((): Promise<void> => Promise.resolve())));
        try { return await restore(); }
        finally {
          this.pendingRead = undefined;
          this.restoreBlocked = true;
          await this.loadPending();
          this.restoreBlocked = false;
        }
      });
    } finally { this.restorationInProgress--; }
  }
  pinMangaChapter(chapter: MangaStorageChapter): () => void {
    const key = mangaKey(chapter);
    if (!this.current() || this.evicting.has(key) || this.claiming.has(key)) throw new Error('MANGA_CACHE_EVICTING');
    this.pins.set(key, (this.pins.get(key) ?? 0) + 1);
    let active = true;
    return (): void => {
      if (!active) return;
      active = false;
      const count = (this.pins.get(key) ?? 1) - 1;
      if (count === 0) this.pins.delete(key); else this.pins.set(key, count);
    };
  }

  async reserveExternalWrite(chapter: MangaStorageChapter, bytes: number, priority: 'foreground' | 'background' = 'foreground',
    kind: 'original' | 'derived' = 'original'): Promise<MangaWriteReservation> {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('MANGA_CACHE_STORAGE_CAPACITY_INVALID');
    await this.loadPending();
    const unpin = this.pinMangaChapter(chapter);
    let cached = false;
    try {
      await this.policyLane.enqueue(async (): Promise<void> => {
        if (!this.current()) throw new Error('MANGA_CACHE_STORAGE_RESTORING');
        cached = kind === 'derived' || await this.authority?.classify(chapter) !== 'download';
        const wanted = bytes + (priority === 'background' ? 32 * MIB : 0);
        const fits = async (): Promise<boolean> => {
          const capacity = await this.mangaStorageCapacity();
          if (!cached) return capacity.freeBytes >= wanted + this.reserved + capacity.systemReserveBytes;
          const files = await this.scan();
          const seen = new Set<string>();
          let size = 0;
          for (const file of files) {
            if (seen.has(file.physicalKey) || file.owners.length === 0) continue;
            if (file.external || await this.authority?.classify(file.owners[0]) !== 'download') size += file.size;
            seen.add(file.physicalKey);
          }
          return capacity.freeBytes >= wanted + this.reserved + capacity.systemReserveBytes &&
            size + wanted + this.cacheReserved <= capacity.cacheBudgetBytes;
        };
        if (!await fits()) await this.evict('capacity', undefined, fits);
        if (!await fits()) throw new ReadingOfflineMaterializationError('storage_full', 'MANGA_CACHE_STORAGE_FULL');
        this.reserved += bytes;
        if (cached) this.cacheReserved += bytes;
      });
    } catch (error) { unpin(); throw error; }
    let active = true;
    return { release: (): void => {
      if (!active) return;
      active = false; this.reserved -= bytes;
      if (cached) this.cacheReserved -= bytes;
      unpin();
    } };
  }

  private policyPath(): string { return `${readerHostFilesDirectory(this.context.filesDir)}/reader-offline/storage-policy.json`; }
  private async readPolicyFile(): Promise<StoragePolicyFile> {
    if (this.policy === undefined) this.policy = (async (): Promise<StoragePolicyFile> => {
      const file = await this.readJson<StoragePolicyFile>(this.policyPath(), (): boolean => !this.closed);
      if (file?.version === 1 && Number.isSafeInteger(file.cleanupAfterDays) && file.cleanupAfterDays >= 1 && file.cleanupAfterDays <= 365 &&
        (file.limitMb === undefined || (Number.isSafeInteger(file.limitMb) && file.limitMb >= 128 && file.limitMb <= 10240))) return file;
      return { version: 1, cleanupAfterDays: 7 };
    })();
    const policy = this.policy;
    try { return await policy; }
    catch (error) { if (this.policy === policy) this.policy = undefined; throw error; }
  }
  async mangaStorageCapacity(): Promise<MangaStorageCapacity> {
    const files = readerHostFilesDirectory(this.context.filesDir);
    const freeBytes = await this.freeSpace.getFreeBytes(files), totalBytes = await this.freeSpace.getTotalBytes?.(files);
    if (!Number.isSafeInteger(freeBytes) || freeBytes < 0 ||
      (totalBytes !== undefined && (!Number.isSafeInteger(totalBytes) || totalBytes < 0))) throw new Error('MANGA_CACHE_STORAGE_CAPACITY_INVALID');
    const systemReserveBytes = totalBytes === undefined ? 512 * MIB : Math.min(512 * MIB, Math.max(64 * MIB, Math.floor(totalBytes / 10)));
    const policy = await this.readPolicyFile();
    const cacheBudgetBytes = Math.min((policy.limitMb ?? 10240) * MIB, totalBytes === undefined ? 10240 * MIB : Math.max(0, totalBytes - systemReserveBytes));
    const derivedBudgetBytes = totalBytes === undefined ? cacheBudgetBytes : Math.floor(cacheBudgetBytes * 0.75);
    return { freeBytes, totalBytes, systemReserveBytes, cacheBudgetBytes, derivedBudgetBytes,
      originalBudgetBytes: totalBytes === undefined ? cacheBudgetBytes : cacheBudgetBytes - derivedBudgetBytes };
  }
  async readPolicy(): Promise<SharedDownloadStoragePolicy> {
    return { capacityBytes: (await this.mangaStorageCapacity()).cacheBudgetBytes, expiryDays: (await this.readPolicyFile()).cleanupAfterDays };
  }
  async configurePolicy(policy: SharedDownloadStoragePolicy): Promise<SharedDownloadStoragePolicy> {
    if (!Number.isSafeInteger(policy.expiryDays) || policy.expiryDays < 1 || policy.expiryDays > 365)
      throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
    await this.policyLane.enqueue(async (): Promise<void> => {
      const current = await this.mangaStorageCapacity();
      const limitMb = policy.capacityBytes === current.cacheBudgetBytes ? (await this.readPolicyFile()).limitMb : policy.capacityBytes / MIB;
      const maximum = current.totalBytes === undefined ? 10240 : Math.min(10240, (current.totalBytes - current.systemReserveBytes) / MIB);
      if (limitMb !== undefined && (!Number.isSafeInteger(limitMb) || limitMb < 128 || limitMb > maximum))
        throw new Error('MANGA_CACHE_STORAGE_POLICY_INVALID');
      const file: StoragePolicyFile = { version: 1, limitMb, cleanupAfterDays: policy.expiryDays };
      await this.json(this.policyPath(), file, (): boolean => !this.closed);
      this.policy = Promise.resolve(file);
    });
    return this.readPolicy();
  }

  async maintainMangaStorage(reason: MangaStorageReason, scope?: MangaStorageScope): Promise<void> {
    await this.loadPending();
    await this.policyLane.enqueue(async (): Promise<void> => { await this.evict(reason, scope); });
  }
  async clearMangaRebuildableCache(scope?: MangaStorageScope): Promise<MangaStorageCleanup> {
    const before = (await this.scan()).filter(file => scope === undefined || file.owners.some(owner =>
      owner.sourceId === scope.sourceId && owner.bookId === scope.bookId));
    await this.maintainMangaStorage('clear', scope);
    return this.readingStorageCleanupReceipt({ files: before });
  }
  private async evict(reason: MangaStorageReason, scope?: MangaStorageScope, enough?: () => Promise<boolean>): Promise<void> {
    if (this.closed || this.restorationInProgress > 0 || this.authority === undefined) return;
    if (this.restoreBlocked) { await this.loadPending(); this.restoreBlocked = false; }
    for (const grant of this.evicting.values()) if (this.inScope(grant, scope)) await this.removeGrant(grant);
    const expiry = reason === 'expiry' ? { nowSeconds: Math.floor(Date.now() / 1000),
      ttlSeconds: (await this.readPolicyFile()).cleanupAfterDays * 86400 } : undefined;
    for (const owner of await this.authority.candidates(reason, scope, expiry)) {
      if (!this.current() || await enough?.() === true) return;
      await this.deleteVersion(owner, undefined, expiry);
    }
    if (scope !== undefined || !this.current()) return;
    await this.external?.clearOrphans?.((): boolean => this.current());
    const files = await this.scan();
    const shared = new Set<string>();
    const count: Map<string, number> = new Map<string, number>();
    for (const file of files) {
      const size = (count.get(file.physicalKey) ?? 0) + 1;
      count.set(file.physicalKey, size); if (size > 1) shared.add(file.physicalKey);
    }
    for (const file of files) {
      if (!this.current()) return;
      if (file.external || file.live || file.identityCorrupt || file.owners.length > 0 ||
        !file.path.startsWith(`${this.root()}/`) || !file.path.includes('/.manga/') ||
        shared.has(file.physicalKey) || this.books.size > 0 || this.pins.size > 0 || !await this.sameFile(file)) continue;
      await unlinkIfPresent(file.path); this.revision++;
    }
  }
  private inScope(owner: MangaStorageChapter, scope?: MangaStorageScope): boolean {
    return scope === undefined || (owner.sourceId === scope.sourceId && owner.bookId === scope.bookId);
  }
  async deleteMangaVersion(chapter: MangaStorageChapter, current?: () => boolean): Promise<boolean> {
    await this.loadPending();
    return this.policyLane.enqueue(() => this.deleteVersion(chapter, current));
  }
  private async deleteVersion(chapter: MangaStorageChapter, current?: () => boolean, expiry?: MangaExpiryGuard): Promise<boolean> {
    const key = mangaKey(chapter), authority = this.authority;
    if (!this.current() || current?.() === false || authority === undefined || this.pins.has(key)) return false;
    const pending = this.evicting.get(key);
    if (pending !== undefined) return this.removeGrant(pending, current);
    if (await authority.classify(chapter) !== 'cache' || this.pins.has(key) || current?.() === false || !this.current()) return false;
    this.claiming.add(key);
    let grant: MangaStorageGrant | undefined;
    try {
      grant = await authority.claim(chapter, expiry);
      if (grant !== undefined) {
        if (mangaKey(grant) !== key || grant.grantToken.length === 0) throw new Error('MANGA_EVICTION_GRANT_INVALID');
        this.evicting.set(key, grant);
      }
    } finally { this.claiming.delete(key); }
    return grant === undefined ? false : this.removeGrant(grant, current);
  }
  private async removeGrant(grant: MangaStorageGrant, current: () => boolean = (): boolean => this.current()): Promise<boolean> {
    const key = mangaKey(grant), authority = this.authority;
    if (authority === undefined || !current() || this.pins.has(key)) return false;
    let removed = false;
    try {
      removed = await this.bookWork(grant.sourceId, grant.bookId, async (): Promise<boolean> => {
        const inventory = await this.scan();
        const files = inventory.filter(file => file.owners.some(owner => mangaKey(owner) === key));
        const physical = new Set(files.map(file => file.physicalKey));
        if (!current() || this.pins.has(key) || inventory.some(file => physical.has(file.physicalKey) &&
          (file.live || file.owners.length !== 1 || mangaKey(file.owners[0]) !== key))) return false;
        const external = files.filter(file => file.external);
        if (external.length > 0 && await this.external?.remove(grant, external) !== true) return false;
        const internal = files.filter(file => !file.external);
        for (const file of internal) if (!current() || !await this.sameFile(file)) return false;
        const ordered = internal.filter(file => !file.path.endsWith('/manga-identity.json'))
          .concat(internal.filter(file => file.path.endsWith('/manga-identity.json')));
        this.revision++;
        for (const file of ordered) { if (!current()) return false; await unlinkIfPresent(file.path); }
        return true;
      });
      return removed;
    } finally {
      await authority.complete(grant, removed);
      if (removed) this.evicting.delete(key);
      this.revision++;
    }
  }
  private async downloadOwners(scope: MangaStorageScope, current?: () => boolean): Promise<MangaStorageChapter[]> {
    const matches = new Map<string, MangaStorageChapter>();
    for (const file of await this.scan()) {
      assertOperationCurrent(current);
      if (file.external) continue;
      for (const owner of file.owners) {
        const key = mangaKey(owner);
        if (this.inScope(owner, scope) && !matches.has(key) && await this.authority?.classify(owner) === 'download') matches.set(key, owner);
      }
    }
    assertOperationCurrent(current);
    return Array.from(matches.values());
  }
  async listMangaDownloadChapters(sourceId: string, bookId: string, current?: () => boolean): Promise<Array<{ sourceId: string; bookId: string; chapterId: string }>> {
    const matches = await this.downloadOwners({ sourceId, bookId }, current), chapters = new Map<string, MangaStorageChapter>();
    for (const owner of matches) chapters.set(owner.chapterId, owner);
    return Array.from(chapters.values()).map(owner => ({ sourceId, bookId, chapterId: owner.chapterId }));
  }
  async listMangaDownloadVersions(chapter: { sourceId: string; bookId: string; chapterId: string }, current?: () => boolean): Promise<string[]> {
    return (await this.downloadOwners(chapter, current)).filter(owner => owner.chapterId === chapter.chapterId).map(owner => owner.contentVersion);
  }
}
