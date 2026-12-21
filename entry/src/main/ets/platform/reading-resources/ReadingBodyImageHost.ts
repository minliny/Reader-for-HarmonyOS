import { mangaTileDecodeHeight, MANGA_MAX_TILE_BYTES, MANGA_POST_SCALE_ROUNDING_PIXELS, type MangaTileDecodeTarget } from '../../common/reading/MangaTileGeometry';
import { image } from '@kit.ImageKit';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import { AsyncSerialLane } from '../../common/AsyncSerialLane';
import { assertOperationCurrent, ensureDirectory, MAX_READING_IMAGE_BYTES, publishBytes, readBounded, sha256Bytes, sha256Text, statIfPresent, unlinkIfPresent,
  type ReadingImageDiskCache, type MangaStorageChapter, type MangaExternalFile, type MangaDisplayRemoval } from './ReadingImageDiskCache';
import type { MangaBodyDiagnosticState, MangaPlatformObservation, MangaPlatformObserver } from './MangaImagePlatform';

type DisplayRemovalGuard = MangaDisplayRemoval & { orphan?: () => Promise<boolean> };

export interface MangaImageDecodeProfile {
  format: 'jpeg' | 'png' | 'webp'; encodedWidth?: number; encodedHeight?: number;
  allocationClass: 'scanline' | 'pngInterlaced' | 'fullFrame';
}
export interface MangaImageMetadataProof {
  status: 'present' | 'absent'; orientation: number | null; sha256: string; bytes: number; transferId?: string; decodeProfile?: MangaImageDecodeProfile;
}
export type MangaImageMetadataInspector = (bytes: Uint8Array, sha256: string, current: () => boolean) => Promise<MangaImageMetadataProof>;

/** A display admission failure carries no evidence of damaged original bytes. */
export class ReadingImagePresentationPolicyError extends Error {
  constructor(code: 'READING_IMAGE_DECODE_WORKING_BUDGET' | 'READING_IMAGE_FRAME_COUNT_INVALID') {
    super(code);
    this.name = 'ReadingImagePresentationPolicyError';
  }
}

export interface ReadingBodyImagePayload {
  pixelMap: image.PixelMap | undefined; fileUri: string; width: number; height: number;
  intrinsicWidth: number; intrinsicHeight: number; regionY?: number; revision: string;
}

const MAX_READING_IMAGE_PIXELS = 4 * 1024 * 1024;
const MAX_READING_IMAGE_DIMENSION = 4096;
const MAX_NOVEL_IMAGE_SOURCE_DIMENSION = 16 * 1024;
const MAX_MANGA_IMAGE_SOURCE_DIMENSION = MAX_NOVEL_IMAGE_SOURCE_DIMENSION;
const MAX_NOVEL_IMAGE_WORKING_BYTES = 64 * 1024 * 1024;
const MAX_MANGA_DECODE_WORKING_BYTES = 32 * 1024 * 1024;
const MAX_MANGA_WEBP_FULL_FRAME_WORKING_BYTES = 64 * 1024 * 1024;
const MAX_MANGA_JPEG_FULL_FRAME_WORKING_BYTES = 80 * 1024 * 1024;
const MAX_READING_DISPLAY_FILE_BYTES = 32 * 1024 * 1024;
const MANGA_WIDE_WEBP_DMA_ROW_STRIDE_MARGIN = 256;
type MangaDisplayPriority = 'foreground' | 'chapter' | 'background' | 'download';
interface MangaDisplayRecord {
  format: number; key: string; owner: MangaStorageChapter; payload: ReadingBodyImagePayload; fileHash: string; fileBytes: number;
}
interface ImageRead { consumers: Set<() => boolean>; promise: Promise<ReadingBodyImagePayload>; }
interface DisplayLease { references: number; owner?: MangaStorageChapter; }

const BODY_TEMPORARY = /^\.reading-body-tmp-[0-9a-f]{64}-[1-9][0-9]*$/;
const BODY_PROCESS_TOKEN = util.generateRandomUUID().replace(/-/g, '').toLowerCase();
const BODY_OUTPUT = /^reading-body-(?:p[0-9a-f]{32}-)?g(?:\d+-\d+x\d+-[0-9a-f]{64}|(?:manga-)?\d+-[0-9a-f]{64}(?:-preview|-region-\d+)?-\d+x\d+)\.(?:png|jpg|webp|img)$/;

function sameDisplayOwner(left: MangaStorageChapter, right: MangaStorageChapter): boolean {
  return left.sourceId === right.sourceId && left.bookId === right.bookId && left.chapterId === right.chapterId &&
    left.contentVersion === right.contentVersion;
}

export class ReadingBodyImageHost {
  static readonly instance: ReadingBodyImageHost = new ReadingBodyImageHost();
  private readonly leases = new Map<string, DisplayLease>();
  private readonly cleanup = new AsyncSerialLane();
  private readonly cleanupFiles = new Set<string>();
  private readonly displayWrites = new Map<string, Promise<void>>();
  private readonly validationLanes = [new AsyncSerialLane(), new AsyncSerialLane()];
  private readonly novelLanes: AsyncSerialLane[] = [new AsyncSerialLane(), new AsyncSerialLane()];
  private activeNormalMangaDecodes: number = 0;
  private largeFullFrameActive: boolean = false;
  private pendingLargeFullFrameDecodes: number = 0;
  private readonly mangaDecodeWaiters: Array<() => void> = [];
  private readonly resourceReads: Map<string, ImageRead> = new Map<string, ImageRead>();
  private writing: number = 0;
  private removing: number = 0;
  private serial: number = 0;
  private generation: number = 0;
  private directory: string = '';
  private mangaDirectory: string = '';
  private diagnosticObserver: MangaPlatformObserver | undefined;
  private mangaMetadataInspector: MangaImageMetadataInspector | undefined;
  private mangaMetadataProofs = new util.LRUCache<string, MangaImageMetadataProof>(128);
  private mangaNaturalSizes = new util.LRUCache<string, { naturalWidth: number; naturalHeight: number }>(128);
  private mangaStorage: ReadingImageDiskCache | undefined;

  attachDiagnosticObserver(observer: MangaPlatformObserver, debug: boolean = false, mode: string = ''): () => void {
    if (!debug || mode !== 'debug' || this.diagnosticObserver !== undefined) throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    this.diagnosticObserver = observer;
    return (): void => { if (this.diagnosticObserver === observer) this.diagnosticObserver = undefined; };
  }
  diagnosticState(debug: boolean = false, mode: string = ''): MangaBodyDiagnosticState {
    if (!debug || mode !== 'debug') throw new Error('MANGA_DIAGNOSTIC_UNAVAILABLE');
    let leases = 0;
    for (const file of this.leases.values()) leases += file.references;
    return { files: this.leases.size, leases, writes: this.writing, removals: this.removing, reads: this.resourceReads.size };
  }
  private observeDiagnostic(event: MangaPlatformObservation): void {
    try { this.diagnosticObserver?.(event); } catch (_) { /* Diagnostic consumers do not own display work. */ }
  }
  setMangaMetadataInspector(inspector?: MangaImageMetadataInspector): void {
    this.mangaMetadataInspector = inspector;
    this.trimMangaMetadataProofs();
  }
  trimMangaMetadataProofs(): void {
    this.mangaMetadataProofs = new util.LRUCache<string, MangaImageMetadataProof>(128);
    this.mangaNaturalSizes = new util.LRUCache<string, { naturalWidth: number; naturalHeight: number }>(128);
  }
  configureDisplayCache(cacheDir: string): void {
    if (cacheDir.trim().length === 0) throw new Error('READING_IMAGE_DISPLAY_DIRECTORY');
    this.releaseAllDisplayFiles();
    this.directory = `${cacheDir}/reader-body-display-v1`;
    this.mangaDirectory = this.directory;
    this.mangaStorage = undefined;
    const directory = this.directory, generation = this.generation;
    void this.cleanup.enqueue(async (): Promise<void> => {
      if (!(await statIfPresent(directory))?.isDirectory()) return;
      for (const name of await fs.listFile(directory)) {
        if (generation !== this.generation) return;
        const path = `${directory}/${name}`;
        if (name.startsWith(`reading-body-p${BODY_PROCESS_TOKEN}-g${generation}-`)) continue;
        if (BODY_OUTPUT.test(name) || (this.writing === 0 && BODY_TEMPORARY.test(name))) await this.removeDisplayFile(path);
      }
    }).catch((): void => { /* Old render files are disposable and can be cleaned later. */ });
  }
  configureMangaDisplayCache(filesDir: string, storage: ReadingImageDiskCache): void {
    if (filesDir.trim().length === 0) throw new Error('MANGA_DISPLAY_DIRECTORY_REQUIRED');
    this.mangaDirectory = `${filesDir}/reader-manga-display-v1`;
    this.mangaStorage = storage;
  }
  isLive(path: string): boolean { return this.leases.has(path); }
  private sidecar(directory: string, key: string): string { return `${directory}/manga-display-${key}.json`; }

  private publicationKey(path: string): string {
    const split = path.lastIndexOf('/');
    const name = path.slice(split + 1);
    const tile = /^reading-body-manga-([0-9a-f]{64})-/.exec(name)?.[1];
    const sidecar = /^(?:manga-display-([0-9a-f]{64})\.json|\.manga-display-([0-9a-f]{64})\.tmp)$/.exec(name);
    const key = tile ?? sidecar?.[1] ?? sidecar?.[2];
    // The sidecar identifies the tile before its output dimensions are known.
    return key === undefined ? path : `${path.slice(0, split + 1)}reading-body-manga-${key}`;
  }
  private async retained(directory: string, key: string, current: () => boolean, background: boolean = false): Promise<MangaDisplayRecord | undefined> {
    const raw = await readBounded(this.sidecar(directory, key), 65536, current, true, background);
    if (raw === undefined) return undefined;
    try {
      const record = JSON.parse(util.TextDecoder.create('utf-8').decodeToString(raw)) as MangaDisplayRecord;
      const payload = record.payload, owner = record.owner;
      const prefix = `file://${directory}/reading-body-manga-${key}-`;
      return record.format === 1 && record.key === key && /^[0-9a-f]{64}$/.test(record.fileHash) &&
        Number.isSafeInteger(record.fileBytes) && record.fileBytes > 0 && record.fileBytes <= MAX_READING_DISPLAY_FILE_BYTES &&
        typeof payload.fileUri === 'string' && payload.fileUri.startsWith(prefix) && !payload.fileUri.slice(prefix.length).includes('/') &&
        [payload.width, payload.height, payload.intrinsicWidth, payload.intrinsicHeight].every(value => Number.isSafeInteger(value) && value > 0) &&
        [owner.sourceId, owner.bookId, owner.chapterId, owner.contentVersion].every(value => typeof value === 'string' && value.length > 0) ?
        record : undefined;
    } catch (_) { return undefined; }
  }
  private async inventory(directory: string, background: boolean): Promise<MangaExternalFile[]> {
    if (directory === '') return [];
    const names = (await statIfPresent(directory))?.isDirectory() === true ? await fs.listFile(directory) : [];
    const files = new Map<string, MangaExternalFile>();
    for (const name of names) {
      const path = `${directory}/${name}`;
      files.set(path, { path, owners: [], live: this.isLive(path) });
    }
    for (const name of names) {
      const key = /^manga-display-([0-9a-f]{64})\.json$/.exec(name)?.[1];
      if (key === undefined) continue;
      let record: MangaDisplayRecord | undefined;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          record = await this.retained(directory, key, (): boolean => true, background);
          break;
        } catch (error) {
          if ((error as Error).message !== 'MANGA_ATOMIC_PAYLOAD_CHANGED') throw error;
          if (attempt === 2) {
            const publication = this.publicationKey(this.sidecar(directory, key));
            for (const file of files.values()) {
              if (this.publicationKey(file.path) === publication) file.live = true;
            }
          }
        }
      }
      if (record === undefined) continue;
      const path = record.payload.fileUri.slice(7), sidecar = this.sidecar(directory, key);
      if (files.has(path)) {
        files.set(path, { path, owners: [record.owner], live: this.isLive(path) });
        files.set(sidecar, { path: sidecar, owners: [record.owner], live: this.isLive(path) });
      }
    }
    for (const [path, lease] of this.leases.entries()) {
      if (lease.owner !== undefined && path.startsWith(`${directory}/`)) {
        files.set(path, { path, owners: [lease.owner], live: true });
      }
    }
    return Array.from(files.values());
  }
  mangaDisplayInventory(background: boolean = true): Promise<MangaExternalFile[]> {
    return this.inventory(this.mangaDirectory, background);
  }
  removeMangaDerived(owner: MangaStorageChapter, files: MangaExternalFile[],
    removal: MangaDisplayRemoval = { current: (): boolean => true }): Promise<boolean> {
    const directory = this.mangaDirectory;
    return this.cleanup.enqueue(async (): Promise<boolean> => {
      const paths = new Set<string>(files.map(file => file.path));
      const selected = (await this.inventory(directory, removal.background !== false)).filter(file => paths.has(file.path));
      if (selected.some(file => file.live || file.owners.length !== 1 || !sameDisplayOwner(owner, file.owners[0]))) return false;
      selected.sort((a, b) => Number(a.path.endsWith('.json')) - Number(b.path.endsWith('.json')));
      const guard: DisplayRemovalGuard = { ...removal, current: (): boolean => directory === this.mangaDirectory && removal.current() };
      for (const file of selected) {
        if (!await this.removeDisplayFile(file.path, guard)) return false;
      }
      return true;
    });
  }
  clearOrphanMangaDisplay(removal: MangaDisplayRemoval = { current: (): boolean => true }): Promise<number> {
    const directory = this.mangaDirectory;
    const current = (): boolean => directory === this.mangaDirectory && removal.current();
    const background = removal.background !== false;
    return this.cleanup.enqueue(async (): Promise<number> => {
      if (directory === '') return 0;
      let removed = 0;
      let capacityStopped = false;
      const capacity = removal.capacity;
      const checkCapacity = capacity === undefined ? undefined : async (): Promise<(() => boolean) | undefined> => {
        const permit = await capacity();
        capacityStopped = permit === undefined;
        return permit;
      };
      for (const file of await this.inventory(directory, background)) {
        if (!current() || directory !== this.mangaDirectory) break;
        if (!file.path.startsWith(`${directory}/`)) continue;
        const name = file.path.slice(directory.length + 1);
        if (this.writing === 0 && file.owners.length === 0 && !file.live && !this.isLive(file.path) &&
          (BODY_TEMPORARY.test(name) || /^\.manga-display-[0-9a-f]{64}\.tmp$/.test(name) ||
            name.startsWith('reading-body-manga-') || /^manga-display-[0-9a-f]{64}\.json$/.test(name))) {
          const guard: DisplayRemovalGuard = { ...removal, current, capacity: checkCapacity,
            orphan: async (): Promise<boolean> => {
            const tileKey = /^reading-body-manga-([0-9a-f]{64})-/.exec(name)?.[1];
            const sidecarKey = /^manga-display-([0-9a-f]{64})\.json$/.exec(name)?.[1];
            const key = tileKey ?? sidecarKey;
            const record = key === undefined ? undefined : await this.retained(directory, key, current, background);
            if (record !== undefined) {
              const tile = record.payload.fileUri.slice(7);
              if (tile === file.path || (sidecarKey !== undefined && await statIfPresent(tile) !== undefined)) return false;
            }
            return await statIfPresent(file.path) !== undefined;
          } };
          if (await this.removeDisplayFile(file.path, guard)) removed++;
          if (capacityStopped) break;
        }
      }
      return removed;
    });
  }

  private computeMangaRegionY(naturalWidth: number, naturalHeight: number, position: number): number {
    const tile = Math.min(naturalHeight, 2048, Math.max(1, Math.floor(1024 * 1024 / naturalWidth)));
    return Math.floor(Math.min(naturalHeight - 1, Math.floor(position * naturalHeight + 0.000001)) / tile) * tile;
  }

  private async resolveMangaRegionY(bytes: Uint8Array, hash: string, position: number, current: () => boolean): Promise<number> {
    const cacheKey = `${hash}:${bytes.byteLength}`;
    let size = this.mangaNaturalSizes.get(cacheKey);
    if (size === undefined) {
      assertOperationCurrent(current);
      const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
      const source = image.createImageSource(buffer);
      if (source === undefined) throw new Error('READING_IMAGE_FORMAT_UNSUPPORTED');
      this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'source' });
      try {
        const info = await source.getImageInfo(0), width = info.size.width, height = info.size.height;
        if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 ||
          !Number.isSafeInteger(width * height)) throw new Error('READING_IMAGE_DIMENSIONS');
        const metadata = await this.assertMangaImageMetadata(source, info.mimeType, bytes, hash, current);
        const flippedAxes = (metadata.orientation ?? 1) >= 5;
        size = { naturalWidth: flippedAxes ? height : width, naturalHeight: flippedAxes ? width : height };
        this.mangaNaturalSizes.put(cacheKey, size);
      } finally {
        await this.releaseNative('source', () => source.release());
      }
    }
    return this.computeMangaRegionY(size.naturalWidth, size.naturalHeight, position);
  }

  async loadMangaBytes(bytes: Uint8Array, owner: MangaStorageChapter, admitted?: () => boolean, position: number = 0,
    preview: boolean = false, priority: MangaDisplayPriority = 'foreground', digest?: string, decodeTarget?: MangaTileDecodeTarget): Promise<ReadingBodyImagePayload> {
    const generation = this.generation, directory = this.mangaDirectory, storage = this.mangaStorage;
    const current = (): boolean => generation === this.generation && directory === this.mangaDirectory &&
      storage === this.mangaStorage && admitted?.() !== false;
    this.admitBytes(bytes, current);
    if (directory === '') throw new Error('MANGA_DISPLAY_UNAVAILABLE');
    if (!Number.isFinite(position) || position < 0 || position > 1) throw new Error('MANGA_REGION_OUT_OF_RANGE');
    const hash = digest ?? await sha256Bytes(bytes);
    const regionY = preview ? 0 : await this.resolveMangaRegionY(bytes, hash, position, current);
    const key = await sha256Text(JSON.stringify(['manga-display-v1', owner.sourceId, owner.bookId, owner.chapterId,
      owner.contentVersion, hash, regionY, preview, ...(decodeTarget === undefined ? [] : [decodeTarget.width ?? 0, decodeTarget.heightLimit ?? 0])]));
    const readCached = async (): Promise<ReadingBodyImagePayload | undefined> => {
      let record: MangaDisplayRecord | undefined;
      for (let attempt = 0; attempt < 3; attempt++) {
        try { record = await this.retained(directory, key, current, priority !== 'foreground'); break; }
        catch (error) {
          if ((error as Error).message !== 'MANGA_ATOMIC_PAYLOAD_CHANGED') throw error;
          assertOperationCurrent(current);
        }
      }
      if (record === undefined || !sameDisplayOwner(record.owner, owner)) return undefined;
      const path = record.payload.fileUri.slice(7);
      if (this.cleanupFiles.has(this.publicationKey(path))) return undefined;
      const before = await statIfPresent(path);
      if (before?.isFile() !== true || before.size !== record.fileBytes) return undefined;
      let disk: Uint8Array | undefined;
      try { disk = await readBounded(path, record.fileBytes, current, false, priority !== 'foreground'); }
      catch (error) {
        if ((error as Error).message === 'MANGA_ATOMIC_PAYLOAD_CHANGED') return undefined;
        throw error;
      }
      if (disk?.length !== record.fileBytes || await sha256Bytes(disk) !== record.fileHash) return undefined;
      if (this.cleanupFiles.has(this.publicationKey(path))) return undefined;
      return this.withDisplayFile(path, async (): Promise<ReadingBodyImagePayload | undefined> => {
        const after = await statIfPresent(path);
        assertOperationCurrent(current);
        if (after?.isFile() !== true || after.ino !== before.ino || after.mtimeNs !== before.mtimeNs ||
          after.size !== before.size) return undefined;
        this.retain(path);
        return record.payload;
      });
    };
    const cached = await readCached();
    if (cached !== undefined) return cached;
    const reservation = await storage?.reserveExternalWrite(owner, Math.max(bytes.length, MANGA_MAX_TILE_BYTES) + 65536,
      priority === 'foreground' ? 'foreground' : 'background', 'derived');
    let payload: ReadingBodyImagePayload | undefined;
    try {
      payload = await this.decodeBytes(bytes, current, position, preview, key, hash, owner, priority !== 'foreground', decodeTarget);
      storage?.recordMangaDisplayPublication();
      assertOperationCurrent(current);
      return payload;
    } catch (error) {
      if (payload !== undefined) this.release(payload.fileUri);
      storage?.recordMangaDisplayPublication();
      throw error;
    } finally { reservation?.release(); }
  }

  async prepareMangaDisplay(bytes: Uint8Array, owner: MangaStorageChapter, current: () => boolean, priority: MangaDisplayPriority,
    onPrepared?: (payload: ReadingBodyImagePayload, position: number) => void): Promise<void> {
    const hash = await sha256Bytes(bytes);
    let height = 1, step = 1;
    for (let y = 0; y < height; y += step) {
      const position = y / height;
      const payload = await this.loadMangaBytes(bytes, owner, current, position, false, priority, hash);
      height = payload.intrinsicHeight;
      step = Math.min(height, 2048, Math.max(1, Math.floor(1024 * 1024 / payload.intrinsicWidth)));
      try { onPrepared?.(payload, position); } finally { this.release(payload.fileUri); }
    }
  }

  async loadDataUri(value: string, isCurrent?: () => boolean): Promise<ReadingBodyImagePayload> {
    return this.decodeBytes(this.readDataUriBytes(value, isCurrent), isCurrent);
  }

  readDataUriBytes(value: string, isCurrent?: () => boolean, maxBytes: number = MAX_READING_IMAGE_BYTES): Uint8Array {
    assertOperationCurrent(isCurrent);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_READING_IMAGE_BYTES ||
      value.length > Math.ceil(maxBytes / 3) * 4 + 4096) throw new Error('READING_IMAGE_DECODE_BUDGET');
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(value.trim());
    if (match === null) throw new Error('reading body image data URI must be base64 image data');
    return this.admitBytes(new util.Base64Helper().decodeSync(match[2], util.Type.MIME), isCurrent, maxBytes);
  }
  private admitBytes(bytes: Uint8Array, current?: () => boolean, limit: number = MAX_READING_IMAGE_BYTES): Uint8Array {
    assertOperationCurrent(current);
    if (bytes.length < 1 || bytes.length > limit) throw new Error('READING_IMAGE_DECODE_BUDGET');
    return bytes;
  }

  async loadBytes(bytes: Uint8Array, isCurrent?: () => boolean, mangaPosition?: number, mangaPreview: boolean = false): Promise<ReadingBodyImagePayload> {
    return this.decodeBytes(bytes, isCurrent, mangaPosition, mangaPreview);
  }


  async loadResource(key: string, readBytes: (current: () => boolean) => Promise<Uint8Array>, admitted?: () => boolean): Promise<ReadingBodyImagePayload> {
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && admitted?.() !== false;
    assertOperationCurrent(current);
    let read = this.resourceReads.get(key);
    if (read === undefined) {
      const consumers = new Set<() => boolean>();
      const active = (): boolean => generation === this.generation && Array.from(consumers).some(consumer => consumer());
      const promise = Promise.resolve().then(() => readBytes(active)).then(bytes => this.loadBytes(bytes, active));
      read = { consumers, promise }; this.resourceReads.set(key, read);
    }
    read.consumers.add(current);
    let payload: ReadingBodyImagePayload | undefined;
    try {
      payload = await read.promise;
      assertOperationCurrent(current);
      this.retain(payload.fileUri.slice(7));
      return payload;
    } finally {
      read.consumers.delete(current);
      if (read.consumers.size === 0) {
        if (this.resourceReads.get(key) === read) this.resourceReads.delete(key);
        if (payload !== undefined) this.release(payload.fileUri);
      }
    }
  }
  private retain(path: string, owner?: MangaStorageChapter): void {
    const lease = this.leases.get(path);
    if (lease === undefined) this.leases.set(path, { references: 1, owner });
    else lease.references++;
  }
  retainMangaDisplay(payload: ReadingBodyImagePayload): ReadingBodyImagePayload | undefined {
    const path = payload.fileUri.slice(7);
    if (payload.pixelMap !== undefined || !this.isLive(path)) return undefined;
    this.retain(path);
    return payload;
  }
  release(uri: string, map?: image.PixelMap): void {
    if (map !== undefined) void map.release().catch((): void => {});
    if (!uri.startsWith('file://')) return;
    const path = uri.slice(7), lease = this.leases.get(path);
    if (lease !== undefined && --lease.references === 0) {
      this.leases.delete(path);
      this.retire(path, lease);
    }
  }
  releaseAllDisplayFiles(retiring?: ReadingImageDiskCache): void {
    if (retiring !== undefined && retiring !== this.mangaStorage) return;
    this.generation++; this.trimMangaMetadataProofs(); this.resourceReads.clear();
    for (const [path, lease] of this.leases) this.retire(path, lease);
    this.leases.clear();
    if (retiring !== undefined) {
      this.mangaStorage = undefined;
      this.mangaMetadataInspector = undefined;
      this.mangaDirectory = '';
      this.directory = '';
    }
  }
  private retire(path: string, lease: DisplayLease): void {
    const transient = lease.owner !== undefined;
    if (!transient && path.startsWith(`${this.mangaDirectory}/reading-body-manga-`)) return;
    const storage = this.mangaStorage;
    this.removing++;
    void this.cleanup.enqueue(async (): Promise<void> => {
      await this.removeDisplayFile(path);
    }).then((): void => {
      if (transient) storage?.recordMangaDisplayPublication();
    }).catch((): void => { /* Display files are rebuildable. */ }).finally((): void => { this.removing--; });
  }

  async validateBytes(bytes: Uint8Array, current?: () => boolean, position?: number): Promise<void> {
    this.admitBytes(bytes, current);
    const work = (): Promise<void> => this.withDecodedPixelMap(bytes, current, async (): Promise<void> => {}, position);
    if (position === undefined) await this.validationLanes[++this.serial % 2].enqueue(work);
    else await work();
  }
  private async decodeBytes(bytes: Uint8Array, admitted?: () => boolean, position?: number, preview: boolean = false,
    mangaKey?: string, digest?: string, owner?: MangaStorageChapter, background: boolean = false, decodeTarget?: MangaTileDecodeTarget): Promise<ReadingBodyImagePayload> {
    const generation = this.generation;
    const current = (): boolean => generation === this.generation && admitted?.() !== false;
    this.admitBytes(bytes, current);
    const hash = digest ?? await sha256Bytes(bytes);
    const persistManga = mangaKey !== undefined && owner !== undefined;
    const targetDirectory = persistManga ? this.mangaDirectory : this.directory;
    const work = (): Promise<ReadingBodyImagePayload> =>
      this.withDecodedPixelMap(bytes, current, async (pixel: image.PixelMap, width: number, height: number, changed: boolean,
        intrinsicWidth: number, intrinsicHeight: number, regionY?: number): Promise<ReadingBodyImagePayload> => {
        const key = preview ? `${hash}-preview` : regionY === undefined ? hash : `${hash}-region-${regionY}`;
        const prefix = persistManga
          ? `${targetDirectory}/reading-body-manga-${mangaKey}-${width}x${height}`
          : `${targetDirectory}/reading-body-p${BODY_PROCESS_TOKEN}-g${generation}-${key}-${width}x${height}`;
        const ext = changed || bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpg' : bytes[0] === 0x52 ? 'webp' : 'img';
        const path = `${prefix}.${ext}`;
        const payload: ReadingBodyImagePayload = {
          pixelMap: undefined, fileUri: `file://${path}`, width, height, intrinsicWidth, intrinsicHeight, regionY,
          revision: `body-image-v2:${width}x${height}:${key}`,
        };
        await this.writeDisplay(path, mangaKey ?? hash, bytes, pixel, changed, current,
          persistManga ? { key: mangaKey, owner, payload, hash } : undefined, background);
        return payload;
      }, position, hash, preview, decodeTarget);
    return position === undefined ? this.novelLanes[++this.serial % 2].enqueue(work) : work();
  }
  private withDisplayFile<T>(path: string, work: () => Promise<T>): Promise<T> {
    const key = this.publicationKey(path);
    const previous = this.displayWrites.get(key) ?? Promise.resolve();
    const result = previous.then(work);
    const tail = result.then((): void => {}, (): void => {});
    this.displayWrites.set(key, tail);
    return result.finally((): void => {
      if (this.displayWrites.get(key) === tail) this.displayWrites.delete(key);
    });
  }

  private removeDisplayFile(path: string, guard?: DisplayRemovalGuard): Promise<boolean> {
    const key = this.publicationKey(path);
    if (this.isLive(path) || this.displayWrites.has(key)) return Promise.resolve(false);
    this.cleanupFiles.add(key);
    return this.withDisplayFile(path, async (): Promise<boolean> => {
      try {
        if (guard?.orphan !== undefined && !await guard.orphan()) return false;
        const capacity = guard?.capacity;
        let permit: (() => boolean) | undefined;
        for (let sample = 0; capacity !== undefined && sample < 8; sample++) {
          permit = await capacity();
          if (permit === undefined) return false;
          if (await statIfPresent(path) === undefined) {
            guard?.onUnlinked?.(path);
            return true;
          }
          if (permit()) break;
        }
        if (guard?.current() === false || (guard?.orphan !== undefined && this.writing !== 0) ||
          this.isLive(path) || (capacity !== undefined && permit?.() !== true)) return false;
        await unlinkIfPresent(path);
        guard?.onUnlinked?.(path);
        return true;
      } finally { this.cleanupFiles.delete(key); }
    });
  }

  private async writeDisplay(path: string, hash: string, bytes: Uint8Array, pixel: image.PixelMap, pack: boolean,
    current: () => boolean, mangaSidecar?: { key: string; owner: MangaStorageChapter; payload: ReadingBodyImagePayload; hash: string },
    background: boolean = false): Promise<void> {
    const directory = path.slice(0, path.lastIndexOf('/'));
    if (directory.length === 0) throw new Error('READING_IMAGE_DISPLAY_DIRECTORY');
    await this.withDisplayFile(path, async (): Promise<void> => {
      assertOperationCurrent(current);
      if (this.isLive(path)) { this.retain(path); return; }
      const temporary = `${directory}/.reading-body-tmp-${hash}-${++this.serial}`;
      this.writing++;
      let publishedPath = false;
      let publishedSidecar: string | undefined;
      let retained = false;
      try {
        await ensureDirectory(directory);
        if (pack) {
          const packer = image.createImagePacker();
          this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'packer' });
          try {
            const file = await fs.open(temporary, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
            try {
              await packer.packToFile(pixel, file.fd, { format: 'image/png', quality: 100 });
              await fs.fsync(file.fd);
            } finally { await fs.close(file); }
            const size = (await fs.stat(temporary)).size;
            if (size < 1 || size > MAX_READING_DISPLAY_FILE_BYTES) throw new Error('MANGA_DISPLAY_BUDGET');
            assertOperationCurrent(current);
            await fs.rename(temporary, path);
            publishedPath = true;
          } catch (error) {
            await unlinkIfPresent(temporary).catch((): void => { /* Clean failed packed display temp file. */ });
            throw error;
          } finally { await this.releaseNative('packer', () => packer.release()); }
        } else {
          await publishBytes(path, temporary, bytes, current);
          publishedPath = true;
        }
        if (mangaSidecar !== undefined) {
          let fileBytes: number;
          let fileHash: string;
          if (pack) {
            const packed = await readBounded(path, MAX_READING_DISPLAY_FILE_BYTES, current, false, background);
            if (packed === undefined) throw new Error('MANGA_DISPLAY_BUDGET');
            fileBytes = packed.length;
            fileHash = await sha256Bytes(packed);
          } else {
            fileBytes = bytes.length;
            fileHash = mangaSidecar.hash;
          }
          const sidecar = this.sidecar(directory, mangaSidecar.key);
          const sidecarTmp = `${directory}/.manga-display-${mangaSidecar.key}.tmp`;
          const record: MangaDisplayRecord = {
            format: 1, key: mangaSidecar.key, owner: mangaSidecar.owner, payload: mangaSidecar.payload, fileHash, fileBytes,
          };
          await publishBytes(sidecar, sidecarTmp, new util.TextEncoder().encodeInto(JSON.stringify(record)), current);
          publishedSidecar = sidecar;
        }
        assertOperationCurrent(current);
        this.retain(path);
        retained = true;
      } catch (error) {
        if (!retained) {
          if (publishedSidecar !== undefined) {
            await unlinkIfPresent(publishedSidecar).catch((): void => { /* Clean unpublished manga display sidecar. */ });
          }
          if (publishedPath) {
            await unlinkIfPresent(path).catch((): void => { /* Clean unpublished display tile. */ });
          }
        }
        throw error;
      } finally { this.writing--; }
    });
  }

  private async assertMangaImageMetadata(source: image.ImageSource, mimeType: string, bytes: Uint8Array,
    sha256: string, isCurrent?: () => boolean): Promise<MangaImageMetadataProof> {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) throw new Error('MANGA_REGION_FORMAT_UNSUPPORTED');
    const frames = await source.getFrameCount().catch((): never => { throw new Error('MANGA_REGION_METADATA_UNAVAILABLE'); });
    assertOperationCurrent(isCurrent);
    if (frames !== 1) throw new Error('MANGA_REGION_ANIMATION_UNSUPPORTED');
    const inspector = this.mangaMetadataInspector;
    if (inspector === undefined) throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    const proofs = this.mangaMetadataProofs, key = `${sha256}:${bytes.byteLength}`;
    const current = (): boolean => inspector === this.mangaMetadataInspector && isCurrent?.() !== false;
    const cached = proofs.get(key);
    if (cached !== undefined) return cached;
    try {
      const proof = await inspector(bytes, sha256, current);
      assertOperationCurrent(current);
      const orientation = proof.orientation;
      if (proof.bytes !== bytes.byteLength || proof.sha256 !== sha256 || !/^[0-9a-f]{64}$/.test(proof.sha256) ||
        (proof.status === 'absent' ? orientation !== null : proof.status !== 'present' || orientation === null ||
          !Number.isSafeInteger(orientation) || orientation < 1 || orientation > 8)) throw new Error('MANGA_METADATA_PROOF_INVALID');
      if (proofs === this.mangaMetadataProofs) proofs.put(key, proof);
      return proof;
    } catch (_) {
      assertOperationCurrent(current);
      throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    }
  }

  private async withDecodedPixelMap<T>(bytes: Uint8Array, current: (() => boolean) | undefined, consume: (
    map: image.PixelMap, width: number, height: number, changed: boolean, intrinsicWidth: number, intrinsicHeight: number,
    regionY?: number) => Promise<T>, position?: number, hash?: string, preview: boolean = false, decodeTarget?: MangaTileDecodeTarget): Promise<T> {
    if (preview && position === undefined) throw new Error('MANGA_REGION_OUT_OF_RANGE');
    assertOperationCurrent(current);
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
    const source = image.createImageSource(buffer);
    if (source === undefined) throw new Error('READING_IMAGE_FORMAT_UNSUPPORTED');
    this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'source' });
    let sourceClosed = false;
    try {
      const info = await source.getImageInfo(0), size = info.size, width = size.width, height = size.height;
      if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 ||
        !Number.isSafeInteger(width * height)) throw new Error('READING_IMAGE_DIMENSIONS');
      const manga = position !== undefined;
      const metadata = manga ? await this.assertMangaImageMetadata(source, info.mimeType, bytes, hash ?? await sha256Bytes(bytes), current) : undefined;
      const profile = metadata?.decodeProfile, orientation = metadata?.orientation ?? 1, flippedAxes = orientation >= 5;
      this.observeDiagnostic({ stage: 'body', event: 'metadata', orientation, format: profile?.format,
        allocationClass: profile?.allocationClass, encodedWidth: profile?.encodedWidth, encodedHeight: profile?.encodedHeight });
      const naturalWidth = flippedAxes ? height : width, naturalHeight = flippedAxes ? width : height;
      const options: image.DecodingOptions = { editable: orientation !== 1 };
      let wanted: image.Size | undefined, regionY: number | undefined;
      let postScale: image.Size | undefined;
      if (position === undefined) {
        const target = this.boundedDecodeSize(width, height);
        if (width > MAX_NOVEL_IMAGE_SOURCE_DIMENSION || height > MAX_NOVEL_IMAGE_SOURCE_DIMENSION ||
          width * height * 8 + target.width * target.height * 4 > MAX_NOVEL_IMAGE_WORKING_BYTES)
          throw new ReadingImagePresentationPolicyError('READING_IMAGE_DECODE_WORKING_BUDGET');
        if (await source.getFrameCount() !== 1) throw new ReadingImagePresentationPolicyError('READING_IMAGE_FRAME_COUNT_INVALID');
        if (target.width !== width || target.height !== height) options.desiredSize = target;
      } else {
        if (!Number.isFinite(position) || position < 0 || position > 1 || naturalWidth > MAX_MANGA_IMAGE_SOURCE_DIMENSION)
          throw new Error('MANGA_REGION_OUT_OF_RANGE');
        options.desiredPixelFormat = image.PixelMapFormat.RGBA_8888;
        options.desiredDynamicRange = image.DecodingDynamicRange.SDR;
        const cropped = info.mimeType === 'image/png' || info.mimeType === 'image/jpeg';
        if (preview) {
          const target = this.boundedDecodeSize(naturalWidth, naturalHeight, 1024 * 1024, 2048);
          wanted = flippedAxes ? { width: target.height, height: target.width } : target;
          if (profile?.allocationClass === 'scanline') wanted = this.admitThumbnail(width, height, wanted);
          options.desiredSize = wanted;
          if (cropped) options.desiredRegion = { x: 0, y: 0, size };
        } else {
          const tile = Math.min(naturalHeight, 2048, Math.max(1, Math.floor(1024 * 1024 / naturalWidth)));
          regionY = Math.floor(Math.min(naturalHeight - 1, Math.floor(position * naturalHeight + 0.000001)) / tile) * tile;
          const extent = Math.min(tile, naturalHeight - regionY);
          wanted = flippedAxes ? { width: extent, height } : { width, height: extent };
          const reverse = orientation === 3 || orientation === 4 || orientation >= 7;
          const edge = reverse ? naturalHeight - regionY - extent : regionY;
          options.desiredRegion = { x: flippedAxes ? edge : 0, y: flippedAxes ? 0 : edge, size: wanted };
          const maxOutputWidth = cropped ? MAX_READING_IMAGE_DIMENSION : MAX_READING_IMAGE_DIMENSION - MANGA_POST_SCALE_ROUNDING_PIXELS;
          const effectiveDecodeTarget: MangaTileDecodeTarget | undefined =
            decodeTarget !== undefined || naturalWidth > MAX_READING_IMAGE_DIMENSION
              ? {
                  width: Math.min(decodeTarget?.width ?? naturalWidth, naturalWidth > MAX_READING_IMAGE_DIMENSION ? maxOutputWidth : MAX_READING_IMAGE_DIMENSION),
                  heightLimit: decodeTarget?.heightLimit,
                }
              : undefined;
          if (effectiveDecodeTarget !== undefined) {
            const decodeWidth = effectiveDecodeTarget.width ?? naturalWidth, heightLimit = effectiveDecodeTarget.heightLimit;
            if (!Number.isSafeInteger(decodeWidth) || decodeWidth < 1 || decodeWidth > naturalWidth ||
              (heightLimit !== undefined && (!Number.isSafeInteger(heightLimit) || heightLimit < 1)))
              throw new Error('MANGA_REGION_OUT_OF_RANGE');
            const decodeHeight = mangaTileDecodeHeight(naturalWidth, extent, decodeWidth, heightLimit);
            const target: image.Size = flippedAxes
              ? { width: decodeHeight, height: decodeWidth } : { width: decodeWidth, height: decodeHeight };
            if (cropped) wanted = target;
            else {
              postScale = target;
              options.editable = true;
            }
          }
          if (cropped) options.desiredSize = wanted;
        }
        if (cropped) options.cropAndScaleStrategy = image.CropAndScaleStrategy.CROP_FIRST;
      }
      const mangaAdmission = manga
        ? this.admitMangaCodec(info, profile, options, preview, preview ? wanted : (postScale ?? options.desiredSize ?? options.desiredRegion?.size))
        : { serialize: false };
      const large = mangaAdmission.serialize;
      if (manga) {
        if (large) this.pendingLargeFullFrameDecodes++;
        while (large
          ? (this.largeFullFrameActive || this.activeNormalMangaDecodes > 0)
          : (this.largeFullFrameActive || this.pendingLargeFullFrameDecodes > 0)) {
          await new Promise<void>(resolve => { this.mangaDecodeWaiters.push(resolve); });
        }
        if (large) {
          this.pendingLargeFullFrameDecodes--;
          this.largeFullFrameActive = true;
        } else {
          this.activeNormalMangaDecodes++;
        }
      }
      let map: image.PixelMap | undefined;
      try {
        assertOperationCurrent(current);
        this.observeDiagnostic({ stage: 'body', event: 'region',
          width: options.desiredRegion?.size.width ?? options.desiredSize?.width ?? width,
          height: options.desiredRegion?.size.height ?? options.desiredSize?.height ?? height, regionY });
        map = await source.createPixelMap(options);
        this.observeDiagnostic({ stage: 'body', event: 'open', resource: 'pixel' });
        assertOperationCurrent(current);
        const raw = await map.getImageInfo();
        if (manga) this.assertMangaPixelBudget(map, raw, postScale !== undefined && info.mimeType === 'image/webp');
        if (wanted !== undefined && (raw.size.width !== wanted.width || raw.size.height !== wanted.height))
          throw new Error('MANGA_REGION_DECODE_MISMATCH');
        let roundedByWebpScale = false;
        if (postScale !== undefined && (postScale.width !== raw.size.width || postScale.height !== raw.size.height)) {
          await map.scale(postScale.width / raw.size.width, postScale.height / raw.size.height);
          assertOperationCurrent(current);
          roundedByWebpScale = info.mimeType === 'image/webp';
        }
        if (orientation === 2 || orientation === 4) await map.flip(orientation === 2, orientation === 4);
        else if (orientation === 3) await map.rotate(180);
        else if (flippedAxes) {
          await map.rotate(orientation === 8 ? 270 : 90);
          assertOperationCurrent(current);
          if (orientation === 5 || orientation === 7) await map.flip(orientation === 5, orientation === 7);
        }
        assertOperationCurrent(current);
        const actual = orientation === 1 && postScale === undefined ? raw : await map.getImageInfo();
        const outputWidth = actual.size.width, outputHeight = actual.size.height;
        if (manga && actual !== raw) this.assertMangaPixelBudget(map, actual);
        if (![outputWidth, outputHeight].every(value => Number.isSafeInteger(value) && value > 0 && value <= MAX_READING_IMAGE_DIMENSION) ||
          outputWidth * outputHeight > MAX_READING_IMAGE_PIXELS) throw new Error('READING_IMAGE_PIXEL_BUDGET');
        const output = postScale ?? wanted;
        const rounding = roundedByWebpScale ? MANGA_POST_SCALE_ROUNDING_PIXELS : 0;
        if (output !== undefined && (Math.abs(outputWidth - (flippedAxes ? output.height : output.width)) > rounding ||
          Math.abs(outputHeight - (flippedAxes ? output.width : output.height)) > rounding)) {
          throw new Error('MANGA_REGION_TRANSFORM_MISMATCH');
        }
        const changed = orientation !== 1 || outputWidth !== width || outputHeight !== height;
        return await consume(map, outputWidth, outputHeight, changed, naturalWidth, naturalHeight, regionY);
      } finally {
        if (map !== undefined) {
          const owned = map;
          map = undefined;
          await this.releaseNative('pixel', () => owned.release());
        }
        if (manga) {
          if (large) this.largeFullFrameActive = false;
          else this.activeNormalMangaDecodes--;
          if (this.mangaDecodeWaiters.length > 0) {
            const waiters = this.mangaDecodeWaiters.splice(0, this.mangaDecodeWaiters.length);
            for (const wake of waiters) wake();
          }
        }
      }
    } finally {
      if (!sourceClosed) {
        sourceClosed = true;
        await this.releaseNative('source', () => source.release());
      }
    }
  }

  private sample(scale: number): number { return scale > 0.5 ? 1 : scale > 0.25 ? 2 : scale > 0.125 ? 4 : 8; }
  private admitThumbnail(width: number, height: number, target: image.Size): image.Size {
    for (const bucket of [1, 2, 4, 8]) {
      const candidate: image.Size = { width: Math.min(target.width, Math.max(1, Math.floor(width / bucket))),
        height: Math.min(target.height, Math.max(1, Math.floor(height / bucket))) };
      const sample = this.sample(Math.max(candidate.width / width, candidate.height / height));
      if (Math.ceil(width / sample) * Math.ceil(height / sample) * 4 <= MAX_MANGA_DECODE_WORKING_BYTES) return candidate;
    }
    throw new Error('MANGA_REGION_MEMORY_BUDGET');
  }

  private admitMangaCodec(info: image.ImageInfo, profile: MangaImageDecodeProfile | undefined,
    options: image.DecodingOptions, preview: boolean, outputSize?: image.Size): { serialize: boolean } {
    const format = info.mimeType.slice('image/'.length), width = info.size.width, height = info.size.height;
    const allocation = profile?.allocationClass;
    if (profile !== undefined && (profile.format !== format || (format !== 'webp' &&
      (profile.encodedWidth !== width || profile.encodedHeight !== height)) ||
      (format === 'webp' ? allocation !== 'fullFrame' : !['scanline', 'pngInterlaced', 'fullFrame'].includes(allocation ?? '')) ||
      (allocation === 'pngInterlaced' && format !== 'png'))) throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
    let working = format === 'jpeg' ? Math.ceil(width / 32) * 32 * Math.ceil(height / 32) * 32 * 8 :
      width * height * (format === 'webp' ? 4 : 8);
    let limit = MAX_MANGA_DECODE_WORKING_BYTES;
    if (allocation === 'fullFrame' && (format === 'webp' || format === 'jpeg') && outputSize !== undefined) {
      const outputBytes = outputSize.width * outputSize.height * 4;
      if (format === 'webp') {
        working = width * height * 4 + outputBytes;
        limit = MAX_MANGA_WEBP_FULL_FRAME_WORKING_BYTES;
      } else {
        // Worst-case 4:4:4 quantized DCT coefficient buffer (2 bytes/sample * 3 planes) plus the cropped/preview output buffer.
        working = Math.ceil(width / 32) * 32 * Math.ceil(height / 32) * 32 * 6 + outputBytes;
        limit = MAX_MANGA_JPEG_FULL_FRAME_WORKING_BYTES;
      }
    } else if (allocation === 'pngInterlaced') {
      working = width * (options.desiredRegion?.size.height ?? height) * 4;
    } else if (allocation === 'scanline') {
      const desired = options.desiredSize, region = options.desiredRegion?.size;
      if (region === undefined || desired === undefined) throw new Error('MANGA_REGION_METADATA_UNAVAILABLE');
      const sample = preview ? this.sample(Math.max(desired.width / width, desired.height / height)) : 1;
      working = Math.max(width * 4, preview ? Math.ceil(width / sample) * Math.ceil(height / sample) * 4 : region.width * region.height * 4);
    }
    if (!Number.isSafeInteger(working) || working <= 0 || working > limit)
      throw new Error('MANGA_REGION_MEMORY_BUDGET');
    return { serialize: working > MAX_MANGA_DECODE_WORKING_BYTES };
  }

  private async releaseNative(resource: 'source' | 'pixel' | 'packer', release: () => Promise<void>): Promise<void> {
    try { await release(); this.observeDiagnostic({ stage: 'body', event: 'release', resource }); }
    catch (_) { this.observeDiagnostic({ stage: 'body', event: 'release-error', resource }); }
  }

  private assertMangaPixelBudget(map: image.PixelMap, info: image.ImageInfo, allowStrideMargin: boolean = false): void {
    const rowBytes = map.getBytesNumberPerRow();
    const bytes = map.getPixelBytesNumber();
    const minimumRow = info.size.width * 4;
    const allowWideStride = allowStrideMargin &&
      (info.size.width > MAX_READING_IMAGE_DIMENSION || info.size.height > MAX_READING_IMAGE_DIMENSION);
    const strideMargin = allowWideStride ? MANGA_WIDE_WEBP_DMA_ROW_STRIDE_MARGIN : 0;
    const maxTileBytes = MANGA_MAX_TILE_BYTES + strideMargin * info.size.height;
    if (info.pixelFormat !== image.PixelMapFormat.RGBA_8888 ||
      !Number.isSafeInteger(rowBytes) || rowBytes < minimumRow ||
      (strideMargin > 0 && rowBytes > minimumRow + strideMargin) ||
      !Number.isSafeInteger(bytes) || bytes < minimumRow * info.size.height ||
      !Number.isSafeInteger(minimumRow * info.size.height) || minimumRow * info.size.height > MANGA_MAX_TILE_BYTES ||
      !Number.isSafeInteger(rowBytes * info.size.height) || rowBytes * info.size.height > maxTileBytes || bytes > maxTileBytes) {
      throw new Error('MANGA_REGION_MEMORY_BUDGET');
    }
  }

  private boundedDecodeSize(width: number, height: number, pixelBudget: number = MAX_READING_IMAGE_PIXELS, dimensionLimit: number = MAX_READING_IMAGE_DIMENSION): image.Size {
    const scale = Math.min(1, dimensionLimit / width, dimensionLimit / height, Math.sqrt(pixelBudget / (width * height)));
    return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
  }
}
